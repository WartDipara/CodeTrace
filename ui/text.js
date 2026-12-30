// Counts use regular English plurals. Labels are supplied in the singular.
export function formatCount(count, label) {
  return count + ' ' + label + (count === 1 ? '' : 's');
}
