//! A Windows job object that holds one CLI run. The packaged CLI is a one-file PyInstaller
//! program: it starts a second process that does the work, and Windows does not end that one
//! with the first. The job does, also if the app itself crashes.

use std::io::{Error, Result};
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::process::Child;

use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub struct Job(OwnedHandle);

impl Job {
    /// A job holding this process and every process it starts from now on.
    pub fn holding(child: &Child) -> Result<Self> {
        // SAFETY: a new job with default security and no name. The handle is checked, then
        // owned by this struct, which closes it once.
        let job = unsafe {
            let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if handle.is_null() {
                return Err(Error::last_os_error());
            }
            Self(OwnedHandle::from_raw_handle(handle))
        };
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: `limits` is the structure this information class asks for, with its size,
        // and both handles are open.
        let done = unsafe {
            SetInformationJobObject(
                job.0.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&limits).cast(),
                size_of_val(&limits) as u32,
            ) != 0
                && AssignProcessToJobObject(job.0.as_raw_handle(), child.as_raw_handle()) != 0
        };
        if done {
            Ok(job)
        } else {
            Err(Error::last_os_error())
        }
    }

    pub fn stop(&self) {
        // SAFETY: the job handle is open for as long as this struct exists.
        unsafe { TerminateJobObject(self.0.as_raw_handle(), 1) };
    }
}
