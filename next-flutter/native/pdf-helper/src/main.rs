fn main() {
    use mootool_flutter_pdf_helper::{bridge, media, pdf_worker};
    let args: Vec<_> = std::env::args_os().collect();
    let result = if args.len() == 2 && args[1] == bridge::ARG {
        bridge::main()
    } else if args.len() == 2 && args[1] == pdf_worker::ARG {
        pdf_worker::worker_main()
    } else if args.len() == 2 && args[1] == media::ARG {
        media::worker_main()
    } else {
        Err("Expected an internal protocol invocation".to_owned())
    };
    if result.is_err() {
        std::process::exit(2);
    }
}
