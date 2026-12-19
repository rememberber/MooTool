use crate::contracts::settings::NetworkSettings;
use reqwest::{Proxy, Url};

fn proxy_url(host: &str, port: &str) -> Result<Url, String> {
    let invalid = || "Invalid proxy settings".to_string();
    let host = host.trim();
    let port = port
        .trim()
        .parse::<u16>()
        .ok()
        .filter(|port| *port > 0)
        .ok_or_else(invalid)?;
    if host.is_empty() {
        return Err(invalid());
    }
    let address = if host.contains("://") {
        host.to_owned()
    } else {
        format!("http://{host}")
    };
    let mut url = Url::parse(&address).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(invalid());
    }
    // The separate port field wins even if a pasted address already has a port.
    url.set_port(Some(port)).map_err(|_| invalid())?;
    Ok(url)
}

pub(super) async fn configured_proxy(network: &NetworkSettings) -> Result<Proxy, String> {
    let endpoint = proxy_url(&network.proxy_host, &network.proxy_port)?;
    let mut proxy = Proxy::all(endpoint).map_err(|_| "Invalid proxy settings".to_string())?;
    let username = network.proxy_username.trim();
    if !username.is_empty() {
        let password = super::secure_credentials::load_proxy_password()
            .await?
            .unwrap_or_default();
        proxy = proxy.basic_auth(username, &password);
    }
    Ok(proxy)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_port_to_bare_hosts_and_full_urls() {
        for (address, expected) in [
            (" proxy.test ", "http://proxy.test:7890/"),
            ("proxy.test:123", "http://proxy.test:7890/"),
            ("https://proxy.test:3128", "https://proxy.test:7890/"),
            ("http://[::1]", "http://[::1]:7890/"),
        ] {
            assert_eq!(proxy_url(address, " 7890 ").unwrap().as_str(), expected);
        }
        for (host, port) in [
            ("", "80"),
            ("https://", "80"),
            ("proxy.test", "0"),
            ("proxy.test", "65536"),
            ("proxy.test", "x"),
        ] {
            assert!(proxy_url(host, port).is_err());
        }
    }
}
