//! gpui-base's components, each drawn from a node of React's tree: it has the behaviour, and the
//! app the look. Those with no behaviour are `<View>`s, on the JavaScript side.

mod button;
mod calendar;
mod chart;
mod checkbox;
mod common;
mod dock;
mod figure;
mod grid_layout;
mod hover;
mod input;
mod layer;
mod link;
mod modal;
mod nav_stack;
mod number;
mod otp;
mod pie_chart;
mod popup;
mod radio;
mod resizable;
mod sankey_chart;
mod scrollbar;
mod slider;
mod switch;
mod tabs;
mod time;
mod toast;
mod toggle;
mod toolbar;
mod trigger;

use gpui_base::LayoutDirection;
use react_gpui::{
    Context, Draw, Module,
    gpui::{App, KeyBinding, NoAction},
};

struct Ui;

impl Module for Ui {
    fn name(&self) -> &'static str {
        "ui"
    }

    fn elements(&self) -> &'static [(&'static str, Draw)] {
        &[
            ("backdrop", modal::backdrop),
            ("button", button::button),
            ("calendar", calendar::calendar),
            ("chart", chart::chart),
            ("chart-axis", figure::part),
            ("chart-part", figure::part),
            ("chart-tooltip", figure::tooltip),
            ("checkbox", checkbox::checkbox),
            ("dock", dock::dock),
            ("dock-content", dock::content),
            ("dock-drop-indicator", dock::indicator),
            ("dock-handle", dock::handle),
            ("dock-split", dock::split),
            ("dock-tab", dock::tab),
            ("dock-tab-list", dock::list),
            ("grid-drag-handle", grid_layout::drag_handle),
            ("grid-item", grid_layout::item),
            ("grid-layout", grid_layout::grid),
            ("grid-placeholder", grid_layout::placeholder),
            ("grid-resize-handle", grid_layout::resize_handle),
            ("hover-trigger", hover::trigger),
            ("input", input::input),
            ("link", link::link),
            ("modal", modal::modal),
            ("nav-page", nav_stack::page),
            ("nav-stack", nav_stack::stack),
            ("number-input-button", number::button),
            ("number-input-field", number::number),
            ("otp-input", otp::otp),
            ("pie-chart", pie_chart::pie_chart),
            ("popup", popup::popup),
            ("radio", radio::radio),
            ("radio-group", radio::group),
            ("resizable", resizable::resizable),
            ("resizable-handle", resizable::handle),
            ("resizable-panel", resizable::panel),
            ("sankey-chart", sankey_chart::sankey_chart),
            ("scrollbar", scrollbar::scrollbar),
            ("scrollbar-thumb", scrollbar::thumb),
            ("slider", slider::slider),
            ("slider-indicator", slider::indicator),
            ("slider-thumb", slider::thumb),
            ("switch", switch::switch),
            ("tab", tabs::tab),
            ("tab-list", tabs::list),
            ("textarea", input::textarea),
            ("time-field", time::time),
            ("time-field-segment", time::segment),
            ("toast", toast::toast),
            ("toast-stack", toast::stack),
            ("toggle", toggle::toggle),
            ("toolbar", toolbar::toolbar),
            ("trigger", trigger::trigger),
        ]
    }

    fn start(&mut self, cx: &mut App) {
        gpui_base::init(cx);
        // It goes by the system's language, and turns arrow keys and sliders round for one that
        // reads from right to left. What an app draws is not turned round.
        LayoutDirection::Ltr.set_global(cx);
        layer::start(cx);

        // gpui-base indents with these in a text of many lines. Tab is to go to the next field, as
        // in a browser, and the others are the app's.
        let [less, more] = if cfg!(target_os = "macos") {
            ["cmd-[", "cmd-]"]
        } else {
            ["ctrl-[", "ctrl-]"]
        };

        cx.bind_keys(
            ["tab", "shift-tab", less, more]
                .map(|key| KeyBinding::new(key, NoAction, Some(input::MANY))),
        );
    }
}

pub fn module(_: &Context) -> Box<dyn Module> {
    Box::new(Ui)
}
