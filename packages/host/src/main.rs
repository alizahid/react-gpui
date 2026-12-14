// The host with no modules built into it. An app that depends on a package with a Rust half
// runs in a host of its own, which `react-gpui` writes and builds with those in it.

fn main() {
    react_gpui::main("react-gpui", &[]);
}
