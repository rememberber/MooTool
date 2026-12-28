//! Explicit, local hardware summary; no hostname, serial number, addresses,
//! environment-variable values, command execution, process enumeration or telemetry.
pub fn summary() -> Result<String, String> {
    let threads = std::thread::available_parallelism().map(|v| v.get()).ok();
    let mem = physical_memory();
    let version = os_version();
    Ok(format!(
        "OS: {}{}\nArchitecture: {}\nLogical CPUs available: {}\nPhysical RAM: {}",
        std::env::consts::OS,
        version.map(|v| format!(" {v}")).unwrap_or_default(),
        std::env::consts::ARCH,
        threads
            .map(|n| n.to_string())
            .unwrap_or_else(|| "Unavailable".into()),
        mem.map(|n| format!("{:.2} GiB ({} bytes)", n as f64 / 1073741824.0, n))
            .unwrap_or_else(|| "Unavailable".into()),
    ))
}
#[cfg(target_os = "macos")]
fn physical_memory() -> Option<u64> {
    let mut value = 0u64;
    let mut length = std::mem::size_of_val(&value);
    // SAFETY: pointer and length describe the initialized destination; read only.
    let rc = unsafe {
        libc::sysctlbyname(
            c"hw.memsize".as_ptr(),
            (&mut value as *mut u64).cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    (rc == 0 && length == std::mem::size_of_val(&value) && value > 0).then_some(value)
}
#[cfg(target_os = "macos")]
fn os_version() -> Option<String> {
    let mut bytes = [0u8; 128];
    let mut length = bytes.len();
    // SAFETY: valid bounded destination buffer; read-only sysctl.
    let rc = unsafe {
        libc::sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            bytes.as_mut_ptr().cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 || length > bytes.len() {
        return None;
    }
    let value = std::str::from_utf8(&bytes[..length])
        .ok()?
        .trim_end_matches('\0');
    (!value.is_empty() && value.bytes().all(|v| v.is_ascii_digit() || v == b'.'))
        .then(|| value.to_owned())
}
#[cfg(target_os = "linux")]
fn physical_memory() -> Option<u64> {
    use std::io::Read;
    let mut s = String::new();
    std::fs::File::open("/proc/meminfo")
        .ok()?
        .take(32768)
        .read_to_string(&mut s)
        .ok()?;
    parse_meminfo(&s)
}
#[cfg(any(target_os = "linux", test))]
fn parse_meminfo(s: &str) -> Option<u64> {
    let v = s.lines().find_map(|l| l.strip_prefix("MemTotal:"))?;
    let mut parts = v.split_ascii_whitespace();
    let n: u64 = parts.next()?.parse().ok()?;
    if parts.next()? != "kB" || parts.next().is_some() || n == 0 {
        return None;
    }
    n.checked_mul(1024)
}
#[cfg(target_os = "windows")]
fn physical_memory() -> Option<u64> {
    #[repr(C)]
    struct MemoryStatusEx {
        length: u32,
        load: u32,
        total_phys: u64,
        avail_phys: u64,
        total_page: u64,
        avail_page: u64,
        total_virtual: u64,
        avail_virtual: u64,
        extended_virtual: u64,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(status: *mut MemoryStatusEx) -> i32;
    }
    let mut status = MemoryStatusEx {
        length: std::mem::size_of::<MemoryStatusEx>() as u32,
        load: 0,
        total_phys: 0,
        avail_phys: 0,
        total_page: 0,
        avail_page: 0,
        total_virtual: 0,
        avail_virtual: 0,
        extended_virtual: 0,
    };
    // SAFETY: correct ABI layout and size field; initialized writable destination.
    let ok = unsafe { GlobalMemoryStatusEx(&mut status) };
    (ok != 0 && status.total_phys > 0).then_some(status.total_phys)
}
#[cfg(not(target_os = "macos"))]
fn os_version() -> Option<String> {
    None
}
#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn physical_memory() -> Option<u64> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn meminfo_is_bounded_and_checked() {
        assert_eq!(
            parse_meminfo("MemTotal:  12345 kB\nMemAvailable: 2 kB"),
            Some(12345 * 1024)
        );
        assert_eq!(parse_meminfo("MemTotal: 18446744073709551615 kB"), None);
        assert_eq!(parse_meminfo("MemTotal: 12345 bytes"), None);
        let s = summary().unwrap();
        assert!(s.contains("Architecture:"));
        assert!(s.contains("Physical RAM:"));
        assert!(!s.contains("Hostname:"));
    }
}
