// Runs a bundled app: `react-gpui path/to/bundle.js`.
//
// With `--dev` it also reads standard input: every line reloads the bundle, and the app quits
// when the input closes. That is how `react-gpui start` drives it.

fn main() {
    let mut arguments: Vec<String> = std::env::args().skip(1).collect();
    let dev = arguments.iter().position(|argument| argument == "--dev");

    if let Some(index) = dev {
        arguments.remove(index);
    }

    let [path] = arguments.as_slice() else {
        eprintln!("usage: react-gpui <bundle.js> [--dev]");
        std::process::exit(2);
    };

    react_gpui::run(path, dev.is_some());
}
