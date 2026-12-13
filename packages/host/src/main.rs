// Runs a bundled app: `react-gpui path/to/bundle.js`.

fn main() {
    let Some(path) = std::env::args().nth(1) else {
        eprintln!("usage: react-gpui <bundle.js>");
        std::process::exit(2);
    };

    match std::fs::read_to_string(&path) {
        Ok(source) => react_gpui::run(&source, &path),
        Err(error) => {
            eprintln!("could not read {path}: {error}");
            std::process::exit(1);
        }
    }
}
