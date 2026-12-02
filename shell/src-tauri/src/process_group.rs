//! The engine's process tree (`docs/SPEC.md` §4.1).
//!
//! Killing the shell must kill the engine and everything it spawned. On POSIX the sidecar becomes its own process
//! group leader, so one `killpg` reaches the engine and its children; on Windows it joins a Job Object that
//! `TerminateJobObject` tears down.

use std::process::{Child, Command};

/// One spawned engine's process group or job object.
pub struct ProcessGroup {
    #[cfg(unix)]
    pid: u32,
    #[cfg(windows)]
    job: windows_job::JobHandle,
}

impl ProcessGroup {
    /// Puts the child in its own process group on POSIX. Windows uses the Job Object after spawn.
    pub fn prepare(command: &mut Command) {
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;

            command.process_group(0);
        }

        #[cfg(not(unix))]
        {
            let _ = command;
        }
    }

    /// Attaches the fresh child to the platform container.
    pub fn attach(child: &Child) -> Result<Self, String> {
        #[cfg(unix)]
        {
            Ok(Self { pid: child.id() })
        }

        #[cfg(windows)]
        {
            let job = windows_job::assign(child)?;

            Ok(Self { job })
        }

        #[cfg(not(any(unix, windows)))]
        {
            let _ = child;

            Ok(Self {})
        }
    }

    /// Kills the whole tree and reaps the child.
    pub fn terminate(&self, child: &mut Child) {
        #[cfg(unix)]
        {
            // SAFETY: `pid` is the child's pid and the group id (set in `prepare`); a dead group returns ESRCH.
            unsafe {
                libc::killpg(self.pid as libc::pid_t, libc::SIGKILL);
            }
        }

        #[cfg(windows)]
        windows_job::terminate(&self.job);

        let _ = child.wait();
    }
}

#[cfg(windows)]
mod windows_job {
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, TerminateJobObject,
    };

    /// The Job Object handle; closed with the engine state.
    pub struct JobHandle(HANDLE);

    // SAFETY: a Win32 job handle is a process-wide kernel handle and may be used from any thread.
    unsafe impl Send for JobHandle {}
    unsafe impl Sync for JobHandle {}

    impl Drop for JobHandle {
        fn drop(&mut self) {
            // SAFETY: the handle is valid until this drop and is closed exactly once.
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    pub fn assign(child: &Child) -> Result<JobHandle, String> {
        // SAFETY: both null arguments mean "unnamed job, default security attributes".
        let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };

        if job.is_null() {
            return Err(format!(
                "could not create the engine job object: {}",
                std::io::Error::last_os_error()
            ));
        }

        let handle = JobHandle(job);
        let process = child.as_raw_handle() as HANDLE;

        // SAFETY: `handle.0` is a fresh, valid job handle and `process` is the live child's handle.
        if unsafe { AssignProcessToJobObject(handle.0, process) } == 0 {
            return Err(format!(
                "could not assign the engine to its job object: {}",
                std::io::Error::last_os_error()
            ));
        }

        Ok(handle)
    }

    pub fn terminate(job: &JobHandle) {
        // SAFETY: the handle is valid until `JobHandle` drops; the exit code is informational.
        unsafe {
            TerminateJobObject(job.0, 1);
        }
    }
}
