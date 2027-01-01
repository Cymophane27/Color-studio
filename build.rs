use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=assets/app.rc");
    println!("cargo:rerun-if-changed=assets/app_icon.ico");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
        let res_obj = out_dir.join("app_icon.o");
        let status = Command::new("windres")
            .args(["-I", "assets", "-i", "assets/app.rc", "-o"])
            .arg(&res_obj)
            .args(["-O", "coff"])
            .status()
            .expect("failed to run windres");
        assert!(status.success(), "windres failed with status {status}");
        println!("cargo:rustc-link-arg={}", res_obj.display());
    }
}
