// The screen's action type in Kotlin: what tapping its controls asks the owner to do.
import { kType } from './kotlin.js';

export { inkOf, lookAs } from '../looks.js';

/** A case name for [label]: its first words as a type ("See all popular" -> SeeAllPopular). */
export function caseName(label, fallback = 'Tap') {
  const words = String(label || '').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).slice(0, 4).join(' ');
  return kType(words, fallback);
}

/** The screen's action type: what tapping its controls asks the owner to do. */
export function actionInterface(type, cases) {
  const lines = ['/** What the screen asks its owner to do. */', `sealed interface ${type} {`];
  for (const [name, payload] of cases) {
    lines.push(payload
      ? `    data class ${name}(val ${payload === 'String' ? 'text' : 'index'}: ${payload}) : ${type}`
      : `    data object ${name} : ${type}`);
  }
  lines.push('}');
  return lines.join('\n');
}
