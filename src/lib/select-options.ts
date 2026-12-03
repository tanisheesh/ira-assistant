/** A `<select>` option whose value is a member of a string union. */
export interface SelectOption<T extends string> {
  value: T;
  label: string;
}

/** Narrows a raw `<select>` value to the union, or undefined when it is not one of the options. */
export function findOptionValue<T extends string>(
  options: readonly SelectOption<T>[],
  raw: string
): T | undefined {
  return options.find((option) => option.value === raw)?.value;
}
