const MANIFEST: &str = include_str!("../Cargo.toml");
const FLATPAK_MANIFEST: &str = include_str!("../../flatpak/io.github.alxbdn.EzReader.yml");
const FLATPAK_DESKTOP: &str = include_str!("../../flatpak/io.github.alxbdn.EzReader.desktop");
const FLATPAK_METAINFO: &str = include_str!("../../flatpak/io.github.alxbdn.EzReader.metainfo.xml");
const LINUX_DEB_WORKFLOW: &str = include_str!("../../.github/workflows/linux-deb.yml");

fn binary_name() -> String {
    let after_bin = MANIFEST.split("[[bin]]").nth(1).expect("Cargo.toml declares a [[bin]] section");
    after_bin
        .lines()
        .filter_map(|line| line.trim().strip_prefix("name = "))
        .next()
        .expect("the [[bin]] section declares a name")
        .trim_matches('"')
        .to_owned()
}

#[test]
fn the_binary_is_called_ezreader() {
    assert_eq!(binary_name(), "ezreader");
}

#[test]
fn the_flatpak_runs_the_same_binary() {
    assert!(
        FLATPAK_MANIFEST.contains(&format!("command: {}", binary_name())),
        "flatpak/io.github.alxbdn.EzReader.yml must run `{}`",
        binary_name()
    );
}

#[test]
fn the_flatpak_desktop_entry_points_at_the_same_binary() {
    assert!(
        FLATPAK_DESKTOP.contains(&format!("Exec={} ", binary_name())),
        "the flatpak desktop entry must exec `{}`",
        binary_name()
    );
    assert!(
        FLATPAK_DESKTOP.contains(&format!("StartupWMClass={}", binary_name())),
        "the flatpak desktop entry must use `{}` as its window class",
        binary_name()
    );
}

#[test]
fn the_appstream_metainfo_declares_the_same_binary() {
    assert!(
        FLATPAK_METAINFO.contains(&format!("<binary>{}</binary>", binary_name())),
        "the AppStream metainfo must declare `{}` as its binary",
        binary_name()
    );
}

#[test]
fn the_deb_workflow_ships_the_same_binary() {
    assert!(
        LINUX_DEB_WORKFLOW.contains(&format!("target/release/{}", binary_name())),
        "the .deb workflow must package `{}`",
        binary_name()
    );
}
