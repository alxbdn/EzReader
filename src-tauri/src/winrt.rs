use std::sync::Once;

pub(crate) fn keep_loaded() {
    static KEPT: Once = Once::new();
    KEPT.call_once(|| {
        let _ = unsafe { windows::Win32::System::Com::CoIncrementMTAUsage() };
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn windows_components_outlive_the_thread_that_loaded_them() {
        let on_a_thread = || std::thread::spawn(crate::ocr::languages).join().unwrap();
        assert_eq!(on_a_thread(), on_a_thread());
    }
}
