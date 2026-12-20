#[cfg(any(target_os = "macos", target_os = "windows"))]
use std::process::Command;
use std::{fs, path::Path};

#[derive(Clone, Debug, PartialEq)]
pub struct MachineIdentity {
    pub manufacturer: String,
    pub model: String,
    pub serial: String,
    pub time_zone: String,
    pub performance_cores: Option<u32>,
    pub efficiency_cores: Option<u32>,
}

pub fn machine_identity() -> MachineIdentity {
    let platform = read_platform();
    MachineIdentity {
        manufacturer: platform.manufacturer,
        model: platform.model,
        serial: mask_serial(&platform.serial),
        time_zone: time_zone_name(),
        performance_cores: platform.performance_cores,
        efficiency_cores: platform.efficiency_cores,
    }
}

struct PlatformHardware {
    manufacturer: String,
    model: String,
    serial: String,
    performance_cores: Option<u32>,
    efficiency_cores: Option<u32>,
}

fn read_platform() -> PlatformHardware {
    #[cfg(target_os = "macos")]
    {
        let model = command_text("sysctl", &["-n", "hw.model"]).unwrap_or_default();
        let ioreg =
            command_text("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"]).unwrap_or_default();
        PlatformHardware {
            manufacturer: if model.is_empty() {
                String::new()
            } else {
                "Apple Inc.".into()
            },
            model,
            serial: ioreg_string(&ioreg, "IOPlatformSerialNumber"),
            performance_cores: command_u32("sysctl", &["-n", "hw.perflevel0.logicalcpu"]),
            efficiency_cores: command_u32("sysctl", &["-n", "hw.perflevel1.logicalcpu"]),
        }
    }
    #[cfg(target_os = "linux")]
    {
        PlatformHardware {
            manufacturer: dmi("sys_vendor"),
            model: dmi("product_name"),
            serial: dmi("product_serial"),
            performance_cores: None,
            efficiency_cores: None,
        }
    }
    #[cfg(target_os = "windows")]
    {
        PlatformHardware {
            manufacturer: registry_value("SystemManufacturer"),
            model: registry_value("SystemProductName"),
            serial: registry_value("SystemSerialNumber"),
            performance_cores: None,
            efficiency_cores: None,
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        PlatformHardware {
            manufacturer: String::new(),
            model: String::new(),
            serial: String::new(),
            performance_cores: None,
            efficiency_cores: None,
        }
    }
}

pub fn mask_serial(value: &str) -> String {
    let value = value.trim();
    if value.is_empty()
        || value.eq_ignore_ascii_case("unknown")
        || value.eq_ignore_ascii_case("none")
        || value.eq_ignore_ascii_case("default string")
    {
        return String::new();
    }
    let chars = value.chars().collect::<Vec<_>>();
    if chars.len() <= 4 {
        return value.to_string();
    }
    format!(
        "{}****{}",
        chars[..2].iter().collect::<String>(),
        chars[chars.len() - 2..].iter().collect::<String>()
    )
}

#[cfg(any(test, target_os = "macos"))]
pub fn ioreg_string(text: &str, key: &str) -> String {
    let marker = format!("\"{key}\"");
    for line in text.lines() {
        let Some(index) = line.find(&marker) else {
            continue;
        };
        let Some(value) = line[index + marker.len()..].split('=').nth(1) else {
            continue;
        };
        return value.trim().trim_matches('"').trim().to_string();
    }
    String::new()
}

fn time_zone_name() -> String {
    let link = fs::read_link("/etc/localtime").ok();
    if let Some(name) = link.as_ref().and_then(|path| zoneinfo_name(path)) {
        return name;
    }
    time::OffsetDateTime::now_local()
        .ok()
        .map(|moment| {
            let offset = moment.offset();
            let hours = offset.whole_hours();
            let minutes = offset.minutes_past_hour().unsigned_abs();
            format!("UTC{hours:+03}:{minutes:02}")
        })
        .unwrap_or_default()
}

fn zoneinfo_name(path: &Path) -> Option<String> {
    let text = path.to_string_lossy();
    let marker = text.find("zoneinfo/")?;
    let name = text[marker + "zoneinfo/".len()..].trim().to_string();
    if name.is_empty() { None } else { Some(name) }
}

#[derive(Debug, PartialEq)]
pub(super) struct MemoryUsage {
    pub used: u64,
    pub available: u64,
    pub active: u64,
}

impl MemoryUsage {
    fn new(total: u64, free: u64, available: u64) -> Self {
        // Electron counts reclaimable cache as used, but not as active.
        let available = available.min(total);
        Self {
            used: total.saturating_sub(free),
            available,
            active: total - available,
        }
    }
}

pub(super) fn memory_usage(system: &sysinfo::System) -> MemoryUsage {
    let total = system.total_memory();
    #[cfg(target_os = "macos")]
    {
        let free = macos_free_bytes().unwrap_or_else(|| system.free_memory());
        let available = command_text("/usr/bin/vm_stat", &[])
            .and_then(|text| macos_active_bytes(&text))
            .filter(|&active| active <= total)
            .map_or(free, |active| total - active);
        MemoryUsage::new(total, free, available)
    }
    #[cfg(not(target_os = "macos"))]
    MemoryUsage::new(total, system.free_memory(), system.available_memory())
}

#[cfg(target_os = "macos")]
fn macos_free_bytes() -> Option<u64> {
    // Match Node's os.freemem(). The free count from HOST_VM_INFO64 used by
    // sysinfo has different speculative-page accounting on macOS.
    static HOST: std::sync::OnceLock<libc::mach_port_t> = std::sync::OnceLock::new();
    #[allow(deprecated)]
    // SAFETY: keep one send right for the process lifetime. The output count
    // is in integer_t units and the kernel writes into a full vm_statistics.
    unsafe {
        let host = *HOST.get_or_init(|| libc::mach_host_self());
        let mut vm: libc::vm_statistics = std::mem::zeroed();
        let mut count = (size_of::<libc::vm_statistics>() / size_of::<libc::integer_t>())
            as libc::mach_msg_type_number_t;
        let status =
            libc::host_statistics(host, libc::HOST_VM_INFO, (&raw mut vm).cast(), &mut count);
        if status != libc::KERN_SUCCESS || count == 0 {
            return None;
        }
        let page_size = u64::try_from(libc::sysconf(libc::_SC_PAGESIZE)).ok()?;
        u64::from(vm.free_count).checked_mul(page_size)
    }
}

#[cfg(any(test, target_os = "macos"))]
fn macos_active_bytes(text: &str) -> Option<u64> {
    let (_, header) = text.lines().next()?.split_once("page size of ")?;
    let page_size = header.split_whitespace().next()?.parse::<u64>().ok()?;
    if page_size == 0 {
        return None;
    }
    let pages = |label: &str| {
        text.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            if key.trim() != label {
                return None;
            }
            value.trim().trim_end_matches('.').parse::<u64>().ok()
        })
    };
    pages("Anonymous pages")?
        .checked_add(pages("Pages wired down")?)?
        .checked_add(pages("Pages occupied by compressor")?)?
        .checked_sub(pages("Pages purgeable")?)?
        .checked_mul(page_size)
}

#[cfg(target_os = "linux")]
fn dmi(name: &str) -> String {
    fs::read_to_string(Path::new("/sys/class/dmi/id").join(name))
        .map(|value| value.trim().to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "windows")]
fn registry_value(name: &str) -> String {
    let Some(text) = command_text(
        "reg",
        &[
            "query",
            r"HKLM\HARDWARE\DESCRIPTION\System\BIOS",
            "/v",
            name,
        ],
    ) else {
        return String::new();
    };
    text.lines()
        .find_map(|line| {
            let mut parts = line.split_whitespace();
            if parts.next()? != name {
                return None;
            }
            parts.nth(1).map(ToString::to_string)
        })
        .unwrap_or_default()
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
fn command_text(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program)
        .args(args)
        .stdin(std::process::Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

#[cfg(target_os = "macos")]
fn command_u32(program: &str, args: &[&str]) -> Option<u32> {
    command_text(program, args)?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_free_memory_from_available_memory() {
        assert_eq!(
            MemoryUsage::new(1000, 100, 400),
            MemoryUsage {
                used: 900,
                available: 400,
                active: 600
            }
        );
        assert_eq!(
            MemoryUsage::new(0, 100, 400),
            MemoryUsage {
                used: 0,
                available: 0,
                active: 0
            }
        );
    }

    #[test]
    fn macos_accounts_for_wired_compressed_and_purgeable_pages() {
        let vm = "Mach Virtual Memory Statistics: (page size of 16384 bytes)\n\
            Pages active: 700.\nAnonymous pages: 500.\nPages purgeable: 30.\n\
            Pages wired down: 200.\nPages occupied by compressor: 50.\n";
        assert_eq!(macos_active_bytes(vm), Some(720 * 16384));
        assert_eq!(
            macos_active_bytes(&vm.replace("16384", "4096")),
            Some(720 * 4096)
        );
        assert_eq!(macos_active_bytes(&vm.replace("500.", "unknown")), None);
        assert_eq!(macos_active_bytes(""), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_macos_memory_counters() {
        assert!(macos_free_bytes().is_some());
        assert!(macos_active_bytes(&command_text("/usr/bin/vm_stat", &[]).unwrap()).is_some());
    }

    #[test]
    fn masks_serials_like_electron() {
        assert_eq!(mask_serial(""), "");
        assert_eq!(mask_serial("unknown"), "");
        assert_eq!(mask_serial("None"), "");
        assert_eq!(mask_serial("AB"), "AB");
        assert_eq!(mask_serial("FVFH1234Q6L"), "FV****6L");
    }

    #[test]
    fn reads_ioreg_serial_assignment() {
        let text = "\"IOPlatformSerialNumber\" = \"FVFH1234Q6L\"\n";
        assert_eq!(ioreg_string(text, "IOPlatformSerialNumber"), "FVFH1234Q6L");
    }

    #[test]
    fn reads_the_local_machine_without_a_full_serial() {
        let identity = machine_identity();
        assert!(
            identity.time_zone.contains('/') || identity.time_zone.starts_with("UTC"),
            "{}",
            identity.time_zone
        );
        if !identity.serial.is_empty() {
            assert!(
                identity.serial.len() <= 4 || identity.serial.contains("****"),
                "{}",
                identity.serial
            );
        }
        #[cfg(target_os = "macos")]
        assert!(
            !identity.model.is_empty(),
            "macOS model should come from hw.model"
        );
    }

    #[test]
    fn reads_a_zoneinfo_name() {
        assert_eq!(
            zoneinfo_name(Path::new("/var/db/timezone/zoneinfo/Asia/Shanghai")).as_deref(),
            Some("Asia/Shanghai")
        );
    }
}
