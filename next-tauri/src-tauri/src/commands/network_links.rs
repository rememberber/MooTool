use std::collections::HashMap;

#[derive(Default)]
pub struct NetworkLink {
    pub kind: String,
    pub status: String,
    pub speed_mbps: Option<f64>,
}

pub fn network_links() -> HashMap<String, NetworkLink> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/sbin/ifconfig")
            .arg("-v")
            .output()
            .ok()
            .filter(|result| result.status.success())
            .map(|result| parse_ifconfig(&String::from_utf8_lossy(&result.stdout)))
            .unwrap_or_default()
    }
    #[cfg(target_os = "linux")]
    {
        linux_links(std::path::Path::new("/sys/class/net"))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    HashMap::new()
}

#[cfg(any(test, target_os = "macos"))]
fn parse_ifconfig(text: &str) -> HashMap<String, NetworkLink> {
    let mut interfaces = HashMap::new();
    let mut current: Option<&mut NetworkLink> = None;
    for line in text.lines().filter(|line| !line.trim().is_empty()) {
        let Some((field, value)) = line.trim().split_once(':') else {
            continue;
        };
        let value = value.trim();
        if !line.starts_with(char::is_whitespace) {
            current = Some(interfaces.entry(field.to_owned()).or_default());
        } else if let Some(link) = current.as_deref_mut() {
            match field {
                "type" => {
                    link.kind = if value.to_ascii_lowercase().contains("wi-fi") {
                        "wireless"
                    } else if value.is_empty() {
                        ""
                    } else {
                        "wired"
                    }
                    .into();
                }
                "status" => {
                    link.status = match value {
                        "active" => "up",
                        "inactive" => "down",
                        _ => "unknown",
                    }
                    .into();
                }
                "link rate" => {
                    if let Some(rate) = parse_link_rate(value) {
                        link.speed_mbps = Some(rate);
                    }
                }
                "uplink rate" if link.speed_mbps.is_none() => {
                    link.speed_mbps = parse_link_rate(value);
                }
                _ => {}
            }
        }
    }
    interfaces
}

#[cfg(any(test, target_os = "macos"))]
fn parse_link_rate(value: &str) -> Option<f64> {
    let mut parts = value.split_whitespace();
    let rate: f64 = parts.next()?.parse().ok()?;
    let multiplier = match parts.next()?.to_ascii_lowercase().as_str() {
        "kbps" => 0.001,
        "mbps" => 1.0,
        "gbps" => 1000.0,
        _ => return None,
    };
    let speed = rate * multiplier;
    (speed.is_finite() && speed > 0.0).then_some(speed)
}

#[cfg(any(test, target_os = "linux"))]
fn linux_links(root: &std::path::Path) -> HashMap<String, NetworkLink> {
    use std::fs;

    let Ok(interfaces) = fs::read_dir(root) else {
        return HashMap::new();
    };
    interfaces
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let path = entry.path();
            let read = |filename| {
                fs::read_to_string(path.join(filename))
                    .unwrap_or_default()
                    .trim()
                    .to_owned()
            };
            let status = read("operstate");
            let kind = if path.join("wireless").is_dir() || path.join("phy80211").exists() {
                "wireless"
            } else if status == "up" && read("type") == "1" {
                "wired"
            } else {
                ""
            };
            let speed_mbps = read("speed")
                .parse::<f64>()
                .ok()
                .filter(|speed| speed.is_finite() && *speed > 0.0);
            Some((
                name,
                NetworkLink {
                    kind: kind.into(),
                    status,
                    speed_mbps,
                },
            ))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_macos_interfaces_and_prefers_link_rate_to_uplink_rate() {
        let links = parse_ifconfig(
            "en0: flags=1<UP> mtu 1500\n\ttype: Wi-Fi\n\tuplink rate: 54 Mbps\n\tlink rate: 1.25 Gbps\n\tstatus: active\n\nen1: flags=0<> mtu 1500\n\ttype: Ethernet\n\tstatus: inactive\n",
        );
        assert_eq!(links.len(), 2);
        assert_eq!(links["en0"].kind, "wireless");
        assert_eq!(links["en0"].status, "up");
        assert_eq!(links["en0"].speed_mbps, Some(1250.0));
        assert_eq!(links["en1"].kind, "wired");
        assert_eq!(links["en1"].status, "down");
        assert_eq!(links["en1"].speed_mbps, None);
    }

    #[test]
    fn reads_linux_operstate_and_ignores_unknown_speed() {
        use std::fs;

        let root = tempfile::tempdir().unwrap();
        let ethernet = root.path().join("eth0");
        let wireless = root.path().join("wlan0");
        fs::create_dir(&ethernet).unwrap();
        fs::create_dir_all(wireless.join("wireless")).unwrap();
        fs::write(ethernet.join("operstate"), "up\n").unwrap();
        fs::write(ethernet.join("type"), "1\n").unwrap();
        fs::write(ethernet.join("speed"), "2500\n").unwrap();
        fs::write(wireless.join("operstate"), "down\n").unwrap();
        fs::write(wireless.join("speed"), "-1\n").unwrap();

        let links = linux_links(root.path());
        assert_eq!(links["eth0"].kind, "wired");
        assert_eq!(links["eth0"].status, "up");
        assert_eq!(links["eth0"].speed_mbps, Some(2500.0));
        assert_eq!(links["wlan0"].kind, "wireless");
        assert_eq!(links["wlan0"].status, "down");
        assert_eq!(links["wlan0"].speed_mbps, None);
    }
}
