//! What a screen reader is told of a node, on the AccessKit tree GPUI keeps: its `role`, one
//! of GPUI's, and its `aria-*` props, each named as GPUI's method for it is.

use std::any::Any;

use gpui::{Div, Element, Role, Stateful, StatefulInteractiveElement, Toggled, accesskit};
use serde_json::Value as Json;

use crate::tree::Node;

/// The role a node has: the one its `role` names, or else the one that goes with what it is.
/// Without one it is not in the tree, and `role="GenericContainer"`, which GPUI never reports,
/// takes it out.
pub(crate) fn role(node: &Node) -> Option<Role> {
    let labelled = node.props.contains_key("aria-label");
    let own = node
        .props
        .get("role")
        .and_then(Json::as_str)
        .and_then(named);

    if own == Some(Role::GenericContainer) {
        return None;
    }

    own.or_else(|| match node.kind.as_str() {
        // What a click does something to is a button unless it says it is something else.
        _ if node.hears("click") => Some(Role::Button),
        "paragraph" => Some(Role::Label),
        "image" | "svg" if labelled => Some(Role::Image),
        _ => None,
    })
    // One that says something of itself is kept, so that what it says is not lost.
    .or_else(|| {
        node.props
            .keys()
            .any(|name| name.starts_with("aria-"))
            .then_some(Role::Group)
    })
}

/// `unseen` is for one that is not painted: a screen reader is told of neither it nor what is in it.
pub(crate) fn describe<E: StatefulInteractiveElement + 'static>(
    mut element: E,
    node: &Node,
    unseen: bool,
) -> E {
    let hidden = unseen || flag(node, "aria-hidden") == Some(true);
    // A package may have given its element a role, which only the app's own `role` replaces.
    // GPUI can be asked only of this type. A component of its own type sets its role as it is
    // drawn, or after `decorate`.
    let given = (&element as &dyn Any)
        .downcast_ref::<Stateful<Div>>()
        .and_then(Element::a11y_role)
        .filter(|_| !node.props.contains_key("role"));
    // What is in one that is not in the tree is still read, so a hidden one is always in it.
    let role = given.or_else(|| role(node));
    let Some(role) = role.or(hidden.then_some(Role::Group)) else {
        // Over a role the package gave: GPUI takes one role, and this one not at all.
        return if node.props.get("role").and_then(Json::as_str) == Some("GenericContainer") {
            element.a11y_synthetic_children(|tree| {
                tree.parent_node().set_role(Role::GenericContainer);
            })
        } else {
            element
        };
    };
    let text = |name: &str| {
        node.props
            .get(name)
            .and_then(Json::as_str)
            .map(str::to_owned)
    };
    let number = |name: &str| node.props.get(name).and_then(Json::as_f64);

    element = element.role(role);

    if let Some(label) = text("aria-label") {
        // What a piece of text says is its value.
        element = if role == Role::Label {
            element.aria_value(label)
        } else {
            element.aria_label(label)
        };
    }
    if let Some(description) = text("aria-description") {
        element = element.aria_description(description);
    }
    if let Some(value) = text("aria-value") {
        element = element.aria_value(value);
    }
    if let Some(value) = number("aria-numeric-value") {
        element = element.aria_numeric_value(value);
    }
    if let Some(value) = number("aria-min-numeric-value") {
        element = element.aria_min_numeric_value(value);
    }
    if let Some(value) = number("aria-max-numeric-value") {
        element = element.aria_max_numeric_value(value);
    }
    if let Some(level) = number("aria-level") {
        // AccessKit counts from none.
        element = element.aria_level(level.max(1.) as usize - 1);
    }
    if let Some(selected) = flag(node, "aria-selected") {
        element = element.aria_selected(selected);
    }
    if let Some(expanded) = flag(node, "aria-expanded") {
        element = element.aria_expanded(expanded);
    }
    if node.props.get("aria-toggled").and_then(Json::as_str) == Some("mixed") {
        element = element.aria_toggled(Toggled::Mixed);
    } else if let Some(toggled) = flag(node, "aria-toggled") {
        element = element.aria_toggled(if toggled {
            Toggled::True
        } else {
            Toggled::False
        });
    }

    // GPUI has no method for these, so they go on the node itself. The app's own role is among
    // them since a component of a package's may set one as it is drawn, over the one from here.
    let own = node
        .props
        .get("role")
        .and_then(Json::as_str)
        .and_then(named);
    let disabled = node.flag("disabled") || flag(node, "aria-disabled") == Some(true);
    let readonly = node.flag("readOnly");
    let several = flag(node, "aria-multiselectable") == Some(true);

    if own.is_some() || disabled || hidden || readonly || several {
        element = element.a11y_synthetic_children(move |tree| {
            let node = tree.parent_node();

            if hidden {
                node.set_hidden();
            } else if let Some(role) = own {
                node.set_role(role);
            }
            name(node);
            if disabled {
                node.set_disabled();
            }
            if readonly {
                node.set_read_only();
            }
            if several {
                node.set_multiselectable();
            }
        });
    }

    element
}

/// AccessKit names a button or a checkbox by the text in it, and not these. An `aria-label` still
/// goes first.
fn name(node: &mut accesskit::Node) {
    if matches!(node.role(), Role::Switch | Role::Tab | Role::TreeItem) {
        node.set_labelled_by(node.children().to_vec());
    }
}

/// A flag, which HTML also writes as a string: icon libraries made for the web give
/// `aria-hidden="true"`.
pub(crate) fn flag(node: &Node, name: &str) -> Option<bool> {
    match node.props.get(name)? {
        Json::Bool(value) => Some(*value),
        Json::String(value) => value.parse().ok(),
        _ => None,
    }
}

/// The role GPUI calls this: `RadioButton`, `SearchInput` and the rest of `Role`.
fn named(name: &str) -> Option<Role> {
    let mut rest = name.chars();
    let first = rest.next().filter(char::is_ascii_uppercase)?;
    // AccessKit reads its roles in camel case.
    let camel = format!("{}{}", first.to_ascii_lowercase(), rest.as_str());

    serde_json::from_value(Json::String(camel)).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(kind: &str, props: &str, events: &[&str]) -> Option<Role> {
        role(&Node {
            kind: kind.to_owned(),
            props: serde_json::from_str(props).unwrap(),
            events: events.iter().map(|&event| event.to_owned()).collect(),
            ..Node::default()
        })
    }

    #[test]
    fn a_node_has_the_role_it_names_or_the_one_that_goes_with_it() {
        assert_eq!(of("view", "{}", &[]), None);
        assert_eq!(of("view", "{}", &["click"]), Some(Role::Button));
        assert_eq!(
            of("view", r#"{"role":"Switch"}"#, &["click"]),
            Some(Role::Switch)
        );
        assert_eq!(
            of("view", r#"{"role":"GenericContainer"}"#, &["click"]),
            None
        );
        assert_eq!(
            of("view", r#"{"aria-label":"Side"}"#, &[]),
            Some(Role::Group)
        );
        assert_eq!(of("image", "{}", &[]), None);
        assert_eq!(
            of("image", r#"{"aria-label":"A cat"}"#, &[]),
            Some(Role::Image)
        );
        assert_eq!(of("paragraph", "{}", &[]), Some(Role::Label));
        assert_eq!(of("paragraph", "{}", &["click"]), Some(Role::Button));
        assert_eq!(of("image", "{}", &["click"]), Some(Role::Button));
    }

    #[test]
    fn a_role_a_package_gave_its_element_is_replaced_only_by_the_apps() {
        use gpui::{InteractiveElement, div};

        let said = |given: Option<Role>, props: &str| {
            let element = div().id("a");
            let element = match given {
                Some(role) => element.role(role),
                None => element,
            };
            let node = Node {
                props: serde_json::from_str(props).unwrap(),
                ..Node::default()
            };

            describe(element, &node, false).a11y_role()
        };
        let labelled = r#"{"aria-label":"Accept"}"#;

        assert_eq!(said(Some(Role::CheckBox), labelled), Some(Role::CheckBox));
        assert_eq!(said(None, labelled), Some(Role::Group));
        assert_eq!(
            said(Some(Role::CheckBox), r#"{"role":"Switch"}"#),
            Some(Role::Switch)
        );
    }

    #[test]
    fn a_flag_can_be_the_string_html_writes() {
        let node = Node {
            props: serde_json::from_str(r#"{"aria-hidden":"true","aria-selected":false}"#).unwrap(),
            ..Node::default()
        };

        assert_eq!(flag(&node, "aria-hidden"), Some(true));
        assert_eq!(flag(&node, "aria-selected"), Some(false));
    }

    /// Run with `GENERATE=1` to write the file, which `bun run generate` in core does.
    #[test]
    fn the_schema_of_roles_typescript_takes_is_gpuis() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../core/src/role.gen.ts");
        let mut union = String::new();

        for role in (0..=u8::MAX).filter_map(Role::n) {
            let camel = serde_json::to_value(role).unwrap();
            let camel = camel.as_str().unwrap();
            let name = camel[..1].to_uppercase() + &camel[1..];

            assert_eq!(named(&name), Some(role));
            union += &format!("\n  | '{name}'");
        }

        let typed = format!(
            "// Generated by `bun run generate` from GPUI's roles. Do not edit.\n\n\
             /** What something is to a screen reader: GPUI's `Role`. */\n\
             export type Role ={union}\n"
        );

        if std::env::var_os("GENERATE").is_some() {
            std::fs::write(path, &typed).unwrap();
        }

        assert!(
            std::fs::read_to_string(path).unwrap() == typed,
            "GPUI's roles have changed: run `bun run generate` in packages/core"
        );
    }

    #[test]
    fn what_is_in_a_switch_a_tab_or_a_tree_item_names_it() {
        for (role, names) in [
            (Role::Switch, 1),
            (Role::Tab, 1),
            (Role::TreeItem, 1),
            (Role::Group, 0),
        ] {
            let mut node = accesskit::Node::new(role);

            node.push_child(accesskit::NodeId(2));
            name(&mut node);
            assert_eq!(node.labelled_by().len(), names, "{role:?}");
        }
    }

    #[test]
    fn a_list_of_which_several_can_be_chosen_says_so() {
        use std::{cell::Cell, rc::Rc};

        use gpui::{Context, InteractiveElement, IntoElement, Render, TestAppContext, Window, div};

        struct List(Rc<Cell<bool>>);

        impl Render for List {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                let said = self.0.clone();

                // GPUI's account of what it tells leaves this out, so it is asked of the node.
                div()
                    .id("a")
                    .role(Role::ListBox)
                    .a11y_synthetic_children(move |tree| {
                        let node = Node {
                            props: serde_json::from_str(r#"{"aria-multiselectable":true}"#)
                                .unwrap(),
                            ..Node::default()
                        };
                        let mut list = describe(div().id("b"), &node, false);

                        Element::a11y_synthetic_children(&mut list, &mut None, tree);
                        said.set(tree.parent_node().is_multiselectable());
                    })
            }
        }

        let mut cx = TestAppContext::single();
        let said = Rc::new(Cell::new(false));
        let (_, cx) = cx.add_window_view(|_, _| List(said.clone()));

        cx.simulate_accessibility_activation();
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();
        assert!(said.get());
    }

    #[test]
    fn the_app_takes_out_what_a_package_gave_a_role() {
        use gpui::{Context, InteractiveElement, IntoElement, Render, TestAppContext, Window, div};

        struct Checkbox;

        impl Render for Checkbox {
            fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
                let node = Node {
                    props: serde_json::from_str(r#"{"role":"GenericContainer"}"#).unwrap(),
                    ..Node::default()
                };

                describe(div().id("a").role(Role::CheckBox), &node, false)
            }
        }

        let mut cx = TestAppContext::single();
        let (_, cx) = cx.add_window_view(|_, _| Checkbox);

        cx.simulate_accessibility_activation();
        cx.update(|window, _| window.refresh());
        cx.run_until_parked();

        let tree = cx
            .update(|window, _| window.debug_a11y_tree_json())
            .unwrap();

        assert!(tree.contains("GenericContainer"), "{tree}");
        assert!(!tree.contains("CheckBox"), "{tree}");
    }
}
