"""Environment and direct-child lifetime for the isolated native restart fixture."""
import subprocess

_OVERRIDES = {
    "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS", "_JAVA_OPTIONS", "CLASSPATH",
    "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH",
    "MOOTOOL_COMPOSE_DATA_DIR",
}


def launch_environment(platform, linux_virtual_display, inherited):
    env = {key: value for key, value in inherited.items() if key.upper() not in _OVERRIDES}
    if linux_virtual_display:
        if platform != "linux-x64" or not env.get("DISPLAY", "").strip():
            raise ValueError("Linux virtual-display renderer requires Linux and an active X11 display")
        # Skiko 0.150.1 reads this supported environment variable in the native JVM.
        # Keep the virtual X11 window and real raster rendering, but avoid relying on GLX.
        env["SKIKO_RENDER_API"] = "SOFTWARE_COMPAT"
    return env


def stop_owned_parent(process, grace_seconds=5, force_seconds=10):
    """Terminate only this fixture's direct Popen child, never a guessed PID or tree."""
    if process.poll() is not None:
        return
    # Windows Popen owns the process handle; on POSIX its unreaped direct child
    # retains the PID, and Popen polls before signalling. No process-name kill.
    process.terminate()
    try:
        process.wait(timeout=grace_seconds)
    except subprocess.TimeoutExpired:
        if process.poll() is None:
            process.kill()
        process.wait(timeout=force_seconds)
    if process.poll() is None:
        raise RuntimeError("Owned native fixture parent did not exit")
