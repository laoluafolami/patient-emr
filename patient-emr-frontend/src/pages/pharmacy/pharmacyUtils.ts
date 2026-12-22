export { Field, inputCls } from '../clinical/ui';

/** yyyy-mm-dd in local time, for date inputs' min attribute. */
export const toDateInputSafe = (d: Date): string => {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
};
