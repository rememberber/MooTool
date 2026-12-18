use std::{fs, path::Path};

use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// Electron applies only the Vault root's .gitignore, case-insensitively.
/// Never inherit the user's global Git exclusions or a containing repository's rules.
pub(crate) struct VaultFilter(Gitignore);

impl VaultFilter {
    pub(crate) fn new(root: &Path, hide_ignored: bool) -> Self {
        let path = root.join(".gitignore");
        if !hide_ignored || !fs::symlink_metadata(&path).is_ok_and(|info| info.is_file()) {
            return Self(Gitignore::empty());
        }
        let mut builder = GitignoreBuilder::new(root);
        builder
            .case_insensitive(true)
            .expect("set Vault pattern case");
        if builder.add(path).is_some() {
            tracing::warn!("some Vault ignore patterns could not be loaded");
        }
        Self(builder.build().unwrap_or_else(|_| Gitignore::empty()))
    }

    // Called top-down, before descending into a directory or opening a file.
    // Negating a child cannot re-include it inside an excluded directory.
    pub(crate) fn visible(&self, relative: &str, directory: bool) -> bool {
        !relative
            .rsplit('/')
            .next()
            .is_some_and(|name| name.starts_with('.'))
            && !self.0.matched(relative, directory).is_ignore()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_root_rules_with_ordered_exceptions_and_directory_boundaries() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(".gitignore"),
            "# comment\n/generated/\ncache/\n*.JSON\n!**/keep.json\n/private/keep.json\nreports/**/draft[0-9].md\n\\#literal.txt\n").unwrap();
        let filter = VaultFilter::new(dir.path(), true);
        assert!(!filter.visible("generated", true));
        assert!(filter.visible("nested/generated", true));
        assert!(!filter.visible("nested/cache", true));
        assert!(filter.visible("nested/cache", false));
        assert!(!filter.visible("a/file.json", false));
        assert!(filter.visible("a/Keep.json", false));
        assert!(!filter.visible("private/keep.json", false));
        assert!(!filter.visible("reports/2026/draft3.md", false));
        assert!(filter.visible("reports/draftx.md", false));
        assert!(!filter.visible("#literal.txt", false));
        let disabled = VaultFilter::new(dir.path(), false);
        assert!(disabled.visible("a/file.json", false));
        assert!(!disabled.visible("a/.private", true));
    }
}
