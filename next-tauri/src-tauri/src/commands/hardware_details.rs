use super::hardware_identity::mask_serial;
use crate::contracts::diagnostics::{HardwareDetails, PhysicalDisk, SystemSnapshot};
use std::{process::Stdio, time::Duration};
use tokio::process::Command;

#[derive(Default)]
pub(super) struct Inventory {
    details: HardwareDetails,
    volumes: Vec<Volume>,
}

struct Volume {
    mount: String,
    device: String,
    total: u64,
    used: u64,
    available: u64,
}

impl Inventory {
    pub(super) fn apply(self, snapshot: &mut SystemSnapshot) {
        snapshot.hardware = Some(self.details);
        for disk in &mut snapshot.disks {
            if let Some(volume) = self.volumes.iter().find(|v| v.mount == disk.mount_point) {
                disk.device = Some(volume.device.clone());
                disk.total_bytes = volume.total;
                disk.used_bytes = Some(volume.used);
                disk.available_bytes = volume.available;
            }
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
        let (devices, cpu, df) = tokio::join!(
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
            output("/bin/df", &["-kPl"])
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
            volumes: parse_volumes(&String::from_utf8_lossy(&df)),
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
            output("df", &["-kPl"])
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
            volumes: parse_volumes(&String::from_utf8_lossy(&df)),
        }
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
            [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
            $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Description, MaxClockSpeed
            $disks = @(Get-PhysicalDisk | Select-Object DeviceId, Model, Manufacturer, SerialNumber, Size, @{N='Kind';E={[string]$_.MediaType}}, @{N='Bus';E={[string]$_.BusType}})
            @{cpu=$cpu; disks=$disks} | ConvertTo-Json -Compress -Depth 3
        "#;
        let data = output(
            "powershell.exe",
            &["-NoProfile", "-NonInteractive", "-Command", script],
        )
        .await;
        Inventory {
            details: windows_details(&data),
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
fn parse_volumes(text: &str) -> Vec<Volume> {
    // APFS volumes share free space. Used space cannot be inferred from total minus available.
    text.lines()
        .filter_map(|line| {
            let (columns, mount) = line.split_once('%')?;
            let mut fields = columns.split_whitespace().rev();
            fields.next()?.parse::<u32>().ok()?;
            let bytes = |v: &str| v.parse::<u64>().ok()?.checked_mul(1024);
            let available = bytes(fields.next()?)?;
            let used = bytes(fields.next()?)?;
            let total = bytes(fields.next()?)?;
            let mut device = fields.collect::<Vec<_>>();
            device.reverse();
            if device.is_empty() || !mount.trim_start().starts_with('/') {
                return None;
            }
            Some(Volume {
                mount: mount.trim_start().into(),
                device: device.join(" "),
                total,
                used,
                available,
            })
        })
        .collect()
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
fn windows_details(data: &[u8]) -> HardwareDetails {
    let value = serde_json::from_slice::<serde_json::Value>(data).unwrap_or_default();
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
        );
        assert_eq!(volumes.len(), 1);
        let volume = &volumes[0];
        assert_eq!(volume.mount, "/Volumes/Test Disk");
        assert_eq!(volume.device, "/dev/disk3s1");
        assert_eq!(volume.used, 100 * 1024);
        assert_eq!(volume.available, 300 * 1024);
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
        let details = windows_details(br#"{
            "cpu":{"Description":"Intel64 Family 6 Model 142 Stepping 10","MaxClockSpeed":3500},
            "disks":[{"DeviceId":"0","Kind":"SSD","Bus":"NVMe","Size":1024,"SerialNumber":"12345678"}]
        }"#);
        assert_eq!(details.cpu_family, "6");
        assert_eq!(details.cpu_model, "142");
        assert_eq!(details.max_frequency_mhz, Some(3500));
        assert_eq!(details.physical_disks[0].interface, "NVMe");
        assert_eq!(details.physical_disks[0].serial, "12****78");
        assert_eq!(windows_details(b""), HardwareDetails::default());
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
