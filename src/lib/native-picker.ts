/** The part of an `<input>` that `openNativePicker` needs (keeps it testable without a DOM). */
export interface PickerInput {
  showPicker?: () => void;
  focus: () => void;
}

/**
 * Opens the browser's native date/time picker. `showPicker()` is missing in older browsers and
 * throws outside a user gesture or inside cross-origin frames; in both cases fall back to focus.
 * Returns whether the native picker was opened.
 */
export function openNativePicker(input: PickerInput): boolean {
  if (typeof input.showPicker !== "function") {
    input.focus();
    return false;
  }
  try {
    input.showPicker();
    return true;
  } catch (err) {
    if (!(err instanceof Error)) throw err;
    input.focus();
    return false;
  }
}
