use super::hardware_identity::mask_serial;
use crate::contracts::diagnostics::{HardwareDetails, PhysicalDisk, SystemDisk, SystemSnapshot};
use std::{process::Stdio, time::Duration};
use tokio::process::Command;

#[derive(Default)]
pub(super) struct Inventory {
    details: HardwareDetails,
    volumes: Vec<Volume>,
    #[cfg(target_os = "windows")]
    adapters: serde_json::Value,
}

struct Volume {
    mount: String,
    device: String,
    file_system: String,
    total: u64,
    used: u64,
    available: u64,
}

impl Inventory {
    pub(super) fn apply(self, snapshot: &mut SystemSnapshot) {
        snapshot.hardware = Some(self.details);
        #[cfg(target_os = "windows")]
        super::network_links::apply_windows_links(&mut snapshot.network_interfaces, &self.adapters);
        merge_volumes(&mut snapshot.disks, self.volumes);
    }
}

fn merge_volumes(disks: &mut Vec<SystemDisk>, volumes: Vec<Volume>) {
    for volume in volumes {
        let existing = disks
            .iter_mut()
            .find(|disk| disk.mount_point == volume.mount);
        if let Some(disk) = existing {
            disk.device = Some(volume.device);
            if !volume.file_system.is_empty() {
                disk.file_system = volume.file_system;
            }
            disk.total_bytes = volume.total;
            disk.used_bytes = Some(volume.used);
            disk.available_bytes = volume.available;
        } else if !volume.file_system.is_empty()
            && (volume.device.starts_with("/dev/") || volume.mount == "/")
        {
            // sysinfo only reports browsable macOS volumes. Electron also shows
            // mounted APFS system volumes with independent used-space counters.
            disks.push(SystemDisk {
                name: volume.device.clone(),
                mount_point: volume.mount,
                file_system: volume.file_system,
                device: Some(volume.device),
                used_bytes: Some(volume.used),
                kind: String::new(),
                total_bytes: volume.total,
                available_bytes: volume.available,
                removable: false,
            });
        }
    }
}

// Each optional probe can fail independently without delaying the rest of the snapshot indefinitely.
async fn output(program: &str, args: &[&str]) -> Vec<u8> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    match tokio::time::timeout(Duration::from_secs(4), cmd.output()).await {
        Ok(Ok(result)) if result.status.success() => result.stdout,
        _ => Vec::new(),
    }
}

pub(super) async fn collect() -> Inventory {
    #[cfg(target_os = "macos")]
    {
        let (devices, cpu, df, mounts) = tokio::join!(
            output(
                "/usr/sbin/ioreg",
                &["-a", "-l", "-r", "-d", "3", "-c", "IOBlockStorageDevice"]
            ),
            output(
                "/usr/sbin/sysctl",
                &[
                    "-i",
                    "machdep.cpu.family",
                    "machdep.cpu.model",
                    "hw.cpufamily",
                    "hw.cpufrequency",
                    "hw.cpufrequency_max"
                ]
            ),
            output("/bin/df", &["-kPl"]),
            output("/sbin/mount", &[])
        );
        let fields = String::from_utf8_lossy(&cpu);
        let mhz = |key| {
            field(&fields, key)
                .and_then(|v| v.parse::<u64>().ok())
                .map(|v| v / 1_000_000)
        };
        Inventory {
            details: HardwareDetails {
                cpu_family: field(&fields, "machdep.cpu.family")
                    .or_else(|| field(&fields, "hw.cpufamily"))
                    .unwrap_or_default()
                    .into(),
                cpu_model: field(&fields, "machdep.cpu.model")
                    .unwrap_or_default()
                    .into(),
                base_frequency_mhz: mhz("hw.cpufrequency"),
                max_frequency_mhz: mhz("hw.cpufrequency_max"),
                physical_disks: mac_disks(&devices),
            },
            volumes: mac_volumes(
                &String::from_utf8_lossy(&df),
                &String::from_utf8_lossy(&mounts),
            ),
        }
    }
    #[cfg(target_os = "linux")]
    {
        let (devices, cpu, df) = tokio::join!(
            output(
                "lsblk",
                &[
                    "--json",
                    "--bytes",
                    "--nodeps",
                    "--paths",
                    "--output",
                    "NAME,TYPE,SIZE,ROTA,TRAN,VENDOR,MODEL,SERIAL"
                ]
            ),
            tokio::fs::read_to_string("/proc/cpuinfo"),
            output("df", &["-kPlT"])
        );
        let fields = cpu.unwrap_or_default();
        let khz = |file| async move {
            let path = std::path::Path::new("/sys/devices/system/cpu/cpu0/cpufreq").join(file);
            tokio::fs::read_to_string(path)
                .await
                .ok()?
                .trim()
                .parse::<u64>()
                .ok()
                .map(|v| v / 1000)
        };
        Inventory {
            details: HardwareDetails {
                cpu_family: field(&fields, "cpu family").unwrap_or_default().into(),
                cpu_model: field(&fields, "model")
                    .or_else(|| field(&fields, "CPU part"))
                    .unwrap_or_default()
                    .into(),
                base_frequency_mhz: khz("base_frequency").await,
                max_frequency_mhz: khz("cpuinfo_max_freq").await,
                physical_disks: linux_disks(&devices),
            },
            volumes: parse_volumes(&String::from_utf8_lossy(&df), true),
        }
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
            [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
            $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Description, MaxClockSpeed
            $disks = @(Get-PhysicalDisk | Select-Object DeviceId, Model, Manufacturer, SerialNumber, Size, @{N='Kind';E={[string]$_.MediaType}}, @{N='Bus';E={[string]$_.BusType}})
            $adapters = @(Get-CimInstance Win32_NetworkAdapter -ErrorAction SilentlyContinue |
                Where-Object { $_.NetConnectionID -and $null -ne $_.NetEnabled } |
                Select-Object NetConnectionID, Name, NetConnectionStatus, AdapterTypeID, Speed)
            @{cpu=$cpu; disks=$disks; adapters=$adapters} | ConvertTo-Json -Compress -Depth 3
        "#;
        let data = output(
            "powershell.exe",
            &["-NoProfile", "-NonInteractive", "-Command", script],
        )
        .await;
        let mut value = serde_json::from_slice::<serde_json::Value>(&data).unwrap_or_default();
        Inventory {
            details: windows_details(&value),
            adapters: value
                .get_mut("adapters")
                .map(serde_json::Value::take)
                .unwrap_or_default(),
            volumes: vec![],
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    Inventory::default()
}

#[cfg(any(test, target_os = "macos", target_os = "linux"))]
fn field<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    text.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        (name.trim() == key).then(|| value.trim())
    })
}

#[cfg(any(test, target_os = "macos", target_os = "linux"))]
fn parse_volumes(text: &str, has_type: bool) -> Vec<Volume> {
    // Match the numeric columns so spaces and percent signs in either name
    // are preserved. APFS volumes share free space; keep each used count.
    let row = regex::Regex::new(r"^(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(?:\d+%|-)\s+(/.*)$")
        .expect("valid df columns");
    text.lines()
        .filter_map(|line| {
            let fields = row.captures(line)?;
            let (device, file_system) = if has_type {
                let (name, kind) = fields[1].rsplit_once(char::is_whitespace)?;
                (name.trim_end(), kind)
            } else {
                (&fields[1], "")
            };
            let bytes = |v: &str| v.parse::<u64>().ok()?.checked_mul(1024);
            Some(Volume {
                device: device.into(),
                file_system: file_system.into(),
                total: bytes(&fields[2])?,
                used: bytes(&fields[3])?,
                available: bytes(&fields[4])?,
                mount: fields[5].into(),
            })
        })
        .collect()
}

#[cfg(any(test, target_os = "macos"))]
fn mac_volumes(df: &str, mounts: &str) -> Vec<Volume> {
    let types = mounts
        .lines()
        .filter_map(|line| {
            let (device, rest) = line.split_once(" on ")?;
            let (mount, options) = rest.rsplit_once(" (")?;
            let fs = options.split([',', ')']).next()?;
            Some(((device, mount), fs))
        })
        .collect::<std::collections::HashMap<_, _>>();
    let mut volumes = parse_volumes(df, false);
    for volume in &mut volumes {
        if let Some(fs) = types.get(&(volume.device.as_str(), volume.mount.as_str())) {
            volume.file_system = fs.to_ascii_uppercase();
        }
    }
    volumes
}

#[cfg(target_os = "macos")]
fn mac_disks(xml: &[u8]) -> Vec<PhysicalDisk> {
    use plist::Value;
    let Ok(Value::Array(devices)) = Value::from_reader_xml(xml) else {
        return vec![];
    };
    devices
        .iter()
        .filter_map(|entry| {
            let device = entry.as_dictionary()?;
            let properties = device.get("Device Characteristics")?.as_dictionary()?;
            let text = |key: &str| {
                properties
                    .get(key)
                    .and_then(Value::as_string)
                    .unwrap_or_default()
                    .trim()
            };
            let bus = device
                .get("Protocol Characteristics")?
                .as_dictionary()?
                .get("Physical Interconnect")?
                .as_string()?;
            if bus == "Virtual Interface" {
                return None;
            }
            let media = device
                .get("IORegistryEntryChildren")?
                .as_array()?
                .iter()
                .filter_map(|driver| {
                    driver
                        .as_dictionary()?
                        .get("IORegistryEntryChildren")?
                        .as_array()
                })
                .flatten()
                .filter_map(Value::as_dictionary)
                .find(|node| node.get("Whole").and_then(Value::as_boolean) == Some(true))?;
            let name = media.get("BSD Name")?.as_string()?;
            let class = device
                .get("IOObjectClass")
                .and_then(Value::as_string)
                .unwrap_or_default();
            Some(PhysicalDisk {
                device: format!("/dev/{name}"),
                kind: match text("Medium Type") {
                    "Solid State" => "SSD",
                    "Rotational" => "HDD",
                    other => other,
                }
                .into(),
                interface: if class.contains("NVMe") { "NVMe" } else { bus }.into(),
                vendor: text("Vendor Name").into(),
                model: text("Product Name").into(),
                serial: mask_serial(text("Serial Number")),
                capacity_bytes: media.get("Size")?.as_unsigned_integer()?,
            })
        })
        .collect()
}

#[cfg(any(test, target_os = "linux", target_os = "windows"))]
fn json_disks(data: &serde_json::Value, windows: bool) -> Vec<PhysicalDisk> {
    data.as_array()
        .into_iter()
        .flatten()
        .filter_map(|disk| {
            let field = |linux: &str, win: &str| &disk[if windows { win } else { linux }];
            let text = |linux, win| field(linux, win).as_str().unwrap_or_default().trim();
            if !windows && disk["type"] != "disk" {
                return None;
            }
            let name = text("name", "DeviceId");
            if name.is_empty() {
                return None;
            }
            let size = field("size", "Size");
            Some(PhysicalDisk {
                device: if windows {
                    format!(r"\\.\PHYSICALDRIVE{name}")
                } else {
                    name.into()
                },
                kind: if windows {
                    text("", "Kind")
                } else {
                    match disk["rota"].as_bool() {
                        Some(true) => "HDD",
                        Some(false) => "SSD",
                        None => "",
                    }
                }
                .into(),
                interface: text("tran", "Bus").into(),
                vendor: text("vendor", "Manufacturer").into(),
                model: text("model", "Model").into(),
                serial: mask_serial(text("serial", "SerialNumber")),
                capacity_bytes: size.as_u64().or_else(|| size.as_str()?.parse().ok())?,
            })
        })
        .collect()
}

#[cfg(any(test, target_os = "linux"))]
fn linux_disks(data: &[u8]) -> Vec<PhysicalDisk> {
    let value = serde_json::from_slice::<serde_json::Value>(data).unwrap_or_default();
    json_disks(&value["blockdevices"], false)
}

#[cfg(any(test, target_os = "windows"))]
fn windows_details(value: &serde_json::Value) -> HardwareDetails {
    let description = value["cpu"]["Description"].as_str().unwrap_or_default();
    let number = |key| {
        let mut words = description.split_whitespace();
        words
            .find(|word| *word == key)
            .and_then(|_| words.next())
            .unwrap_or_default()
            .to_owned()
    };
    HardwareDetails {
        cpu_family: number("Family"),
        cpu_model: number("Model"),
        max_frequency_mhz: value["cpu"]["MaxClockSpeed"].as_u64(),
        physical_disks: json_disks(&value["disks"], true),
        ..Default::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_used_space_independently_of_shared_or_reserved_space() {
        let volumes = parse_volumes(
            "Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 1000 100 300 25%  /Volumes/Test Disk\ninvalid 12 4 4 50%\n",
            false,
        );
        assert_eq!(volumes.len(), 1);
        let volume = &volumes[0];
        assert_eq!(volume.mount, "/Volumes/Test Disk");
        assert_eq!(volume.device, "/dev/disk3s1");
        assert_eq!(volume.used, 100 * 1024);
        assert_eq!(volume.available, 300 * 1024);
    }

    #[test]
    fn includes_local_apfs_volumes_missing_from_browsable_disks() {
        let df = "/dev/disk3s5 200 40 100 29% /System/Volumes/Data\n/dev/disk5 100 10 90 10% /Volumes/50% Backup\ndevfs 30 10 20 33% /dev";
        let mounts = "/dev/disk3s5 on /System/Volumes/Data (apfs, local)\n/dev/disk5 on /Volumes/50% Backup (exfat, local)\ndevfs on /dev (devfs, local)";
        let mut disks = vec![];
        merge_volumes(&mut disks, mac_volumes(df, mounts));
        merge_volumes(&mut disks, mac_volumes(df, mounts));
        assert_eq!(disks.len(), 2);
        assert_eq!(disks[0].file_system, "APFS");
        assert_eq!(disks[0].used_bytes, Some(40 * 1024));
        assert_eq!(disks[1].mount_point, "/Volumes/50% Backup");
        assert_eq!(disks[1].file_system, "EXFAT");
    }

    #[test]
    fn reads_linux_filesystem_types_and_keeps_device_names_intact() {
        let volumes = parse_volumes(
            "/dev/mapper/50% Storage ext4 1000 600 350 64% /mnt/Test Data\nbad row",
            true,
        );
        assert_eq!(volumes.len(), 1);
        assert_eq!(volumes[0].device, "/dev/mapper/50% Storage");
        assert_eq!(volumes[0].file_system, "ext4");
        assert_eq!(volumes[0].mount, "/mnt/Test Data");
    }

    #[test]
    fn matches_whole_cpu_field_names() {
        assert_eq!(
            field("model name : Demo\nmodel\t: 142\n", "model"),
            Some("142")
        );
        assert_eq!(field("hw.cpufamily: 12345", "hw.cpufamily"), Some("12345"));
    }

    #[test]
    fn linux_filters_partitions_and_masks_serials() {
        let disks = linux_disks(br#"{"blockdevices":[
            {"type":"disk","name":"/dev/sda","rota":false,"model":" Disk A ","size":"12000","serial":"AB123456CD"},
            {"type":"part","name":"/dev/sda1","size":3000},
            {"type":"loop","name":"/dev/loop0","size":100}
        ]}"#);
        assert_eq!(disks.len(), 1);
        assert_eq!(disks[0].kind, "SSD");
        assert_eq!(disks[0].model, "Disk A");
        assert_eq!(disks[0].serial, "AB****CD");
        assert_eq!(disks[0].capacity_bytes, 12000);
        assert!(linux_disks(b"unavailable").is_empty());
    }

    #[test]
    fn windows_maps_processor_description_and_physical_media() {
        let details = windows_details(&serde_json::json!({
            "cpu":{"Description":"Intel64 Family 6 Model 142 Stepping 10","MaxClockSpeed":3500},
            "disks":[{"DeviceId":"0","Kind":"SSD","Bus":"NVMe","Size":1024,"SerialNumber":"12345678"}]
        }));
        assert_eq!(details.cpu_family, "6");
        assert_eq!(details.cpu_model, "142");
        assert_eq!(details.max_frequency_mhz, Some(3500));
        assert_eq!(details.physical_disks[0].interface, "NVMe");
        assert_eq!(details.physical_disks[0].serial, "12****78");
        assert_eq!(
            windows_details(&serde_json::Value::Null),
            HardwareDetails::default()
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_reads_whole_drives_and_excludes_disk_images() {
        let xml = r#"<plist version="1.0"><array><dict>
            <key>IOObjectClass</key><string>IONVMeBlockStorageDevice</string>
            <key>Device Characteristics</key><dict>
              <key>Medium Type</key><string>Solid State</string>
              <key>Serial Number</key><string>AB123456CD</string>
            </dict>
            <key>Protocol Characteristics</key><dict><key>Physical Interconnect</key><string>PCI-Express</string></dict>
            <key>IORegistryEntryChildren</key><array><dict><key>IORegistryEntryChildren</key><array><dict>
              <key>BSD Name</key><string>disk0</string><key>Whole</key><true/><key>Size</key><integer>1024</integer>
            </dict></array></dict></array>
        </dict></array></plist>"#;
        let disks = mac_disks(xml.as_bytes());
        assert_eq!(disks.len(), 1);
        assert_eq!(disks[0].interface, "NVMe");
        assert_eq!(disks[0].serial, "AB****CD");
        assert_eq!(disks[0].device, "/dev/disk0");
        assert!(mac_disks(xml.replace("PCI-Express", "Virtual Interface").as_bytes()).is_empty());
    }
}
