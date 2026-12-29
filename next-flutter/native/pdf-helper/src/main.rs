fn main() {
    use mootool_flutter_pdf_helper::{bridge, media, pdf_worker, signature};
    let args: Vec<_> = std::env::args_os().collect();
    #[cfg(target_os = "macos")]
    if args.len() == 2 {
        use mootool_flutter_pdf_helper::update_runtime;
        let result = if args[1] == update_runtime::PREPARE_ARG {
            Some(update_runtime::prepare_main())
        } else if args[1] == update_runtime::HANDOFF_ARG {
            Some(update_runtime::handoff_main())
        } else if args[1] == update_runtime::TRIAL_ARG {
            Some(update_runtime::trial_probe_main())
        } else if args[1] == update_runtime::MAINTENANCE_ARG {
            Some(update_runtime::maintenance_main())
        } else {
            None
        };
        if let Some(result) = result {
            if result.is_err() {
                std::process::exit(2);
            }
            return;
        }
    }
    let result = if args.len() == 2 && args[1] == bridge::ARG {
        bridge::main()
    } else if args.len() == 2 && args[1] == pdf_worker::ARG {
        pdf_worker::worker_main()
    } else if args.len() == 2 && args[1] == media::ARG {
        media::worker_main()
    } else if args.len() == 2 && args[1] == signature::ARG_V2 {
        signature::worker_v2_main()
    } else if args.len() == 2 && args[1] == signature::ARG {
        signature::worker_main()
    } else {
        Err("Expected an internal protocol invocation".to_owned())
    };
    if result.is_err() {
        std::process::exit(2);
    }
}
