use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc,
    },
    thread,
};

#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicBool>);
impl Cancel {
    pub fn request(&self) {
        self.0.store(true, Ordering::Release);
    }
    pub fn check(&self) -> Result<(), String> {
        if self.0.load(Ordering::Acquire) {
            Err("Cancelled".into())
        } else {
            Ok(())
        }
    }
}
#[derive(Clone, Default)]
pub struct Progress(Arc<AtomicUsize>);
impl Progress {
    pub fn set(&self, percent: usize) {
        self.0.store(percent.min(100), Ordering::Release);
    }
    pub fn get(&self) -> usize {
        self.0.load(Ordering::Acquire)
    }
}

/// One bounded background operation owned by the UI. Dropping requests cancellation.
pub struct Task<T> {
    cancel: Cancel,
    progress: Progress,
    result: mpsc::Receiver<Result<T, String>>,
}
impl<T: Send + 'static> Task<T> {
    pub fn spawn(f: impl FnOnce(Cancel, Progress) -> Result<T, String> + Send + 'static) -> Self {
        let (send, result) = mpsc::sync_channel(1);
        let cancel = Cancel::default();
        let progress = Progress::default();
        let c = cancel.clone();
        let p = progress.clone();
        thread::spawn(move || {
            let _ = send.send(f(c, p));
        });
        Self {
            cancel,
            progress,
            result,
        }
    }
    pub fn cancel(&self) {
        self.cancel.request();
    }
    pub fn progress(&self) -> usize {
        self.progress.get()
    }
    pub fn poll(&self) -> Option<Result<T, String>> {
        match self.result.try_recv() {
            Ok(v) => Some(v),
            Err(mpsc::TryRecvError::Empty) => None,
            Err(mpsc::TryRecvError::Disconnected) => {
                Some(Err("Background task stopped without a result.".into()))
            }
        }
    }
}
impl<T> Drop for Task<T> {
    fn drop(&mut self) {
        self.cancel.request();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancelled_not_success() {
        let task = Task::<()>::spawn(|c, _| {
            loop {
                c.check()?;
                thread::sleep(std::time::Duration::from_millis(1));
            }
        });
        task.cancel();
        let mut v = None;
        for _ in 0..100 {
            if let Some(x) = task.poll() {
                v = Some(x);
                break;
            }
            thread::sleep(std::time::Duration::from_millis(2));
        }
        assert_eq!(v.unwrap().unwrap_err(), "Cancelled");
    }
    #[test]
    fn task_value_and_progress() {
        let task = Task::spawn(|_, p| {
            p.set(100);
            Ok(42usize)
        });
        let mut value = None;
        for _ in 0..100 {
            if let Some(x) = task.poll() {
                value = Some(x);
                break;
            }
            thread::sleep(std::time::Duration::from_millis(2));
        }
        assert_eq!(value.unwrap().unwrap(), 42);
        assert_eq!(task.progress(), 100);
    }
}
