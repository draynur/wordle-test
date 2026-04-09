import chalk from 'chalk';
import { readFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { performance as perf } from 'perf_hooks';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORD_FILE = join(__dirname, 'valid-wordle-words.txt');

// --- Word loading ---

async function loadWords() {
  const text = await readFile(WORD_FILE, 'utf8');
  const words = text.split('\n').map(w => w.trim()).filter(w => w.length === 5);
  console.log(chalk.dim(`Loaded ${words.length} five-letter words.`));
  return words;
}

// --- Byte encoding: word i occupies flat[i*5 .. i*5+4], values 0-25 (a=0) ---

function encodeWords(words) {
  const flat = new Uint8Array(words.length * 5);
  for (let i = 0; i < words.length; i++) {
    const off = i * 5;
    for (let j = 0; j < 5; j++) flat[off + j] = words[i].charCodeAt(j) - 97;
  }
  return flat;
}

// --- Standard Wordle scoring (string-based, used for display and anagram section) ---

function score(guess, target) {
  const result = new Array(5).fill('gray');
  const targetLeft = [...target];
  for (let i = 0; i < 5; i++) {
    if (guess[i] === target[i]) { result[i] = 'green'; targetLeft[i] = null; }
  }
  for (let i = 0; i < 5; i++) {
    if (result[i] === 'green') continue;
    const idx = targetLeft.indexOf(guess[i]);
    if (idx !== -1) { result[i] = 'yellow'; targetLeft[idx] = null; }
  }
  return result;
}

// --- Chalk display helpers ---

function renderTile(letter, color) {
  const u = letter.toUpperCase();
  switch (color) {
    case 'green':  return chalk.bgGreen.black.bold(` ${u} `);
    case 'yellow': return chalk.bgYellow.black.bold(` ${u} `);
    default:       return chalk.bgGray.white.bold(` ${u} `);
  }
}

function renderWord(word, result) {
  return word.split('').map((l, i) => renderTile(l, result[i])).join('');
}

// --- Fast yellow count (allocation-free, offset-based into flat array) ---

const _st = new Uint8Array(5);
const _sg = new Uint8Array(5);

function fastYellowCount(flat, gOff, tOff) {
  _st[0]=flat[tOff];   _st[1]=flat[tOff+1]; _st[2]=flat[tOff+2];
  _st[3]=flat[tOff+3]; _st[4]=flat[tOff+4];
  _sg[0]=0; _sg[1]=0; _sg[2]=0; _sg[3]=0; _sg[4]=0;
  if (flat[gOff]  ===_st[0]) { _st[0]=255; _sg[0]=1; }
  if (flat[gOff+1]===_st[1]) { _st[1]=255; _sg[1]=1; }
  if (flat[gOff+2]===_st[2]) { _st[2]=255; _sg[2]=1; }
  if (flat[gOff+3]===_st[3]) { _st[3]=255; _sg[3]=1; }
  if (flat[gOff+4]===_st[4]) { _st[4]=255; _sg[4]=1; }
  let y = 0;
  if (!_sg[0]) { const b=flat[gOff];   for(let j=0;j<5;j++){if(_st[j]===b){y++;_st[j]=255;break;}} }
  if (!_sg[1]) { const b=flat[gOff+1]; for(let j=0;j<5;j++){if(_st[j]===b){y++;_st[j]=255;break;}} }
  if (!_sg[2]) { const b=flat[gOff+2]; for(let j=0;j<5;j++){if(_st[j]===b){y++;_st[j]=255;break;}} }
  if (!_sg[3]) { const b=flat[gOff+3]; for(let j=0;j<5;j++){if(_st[j]===b){y++;_st[j]=255;break;}} }
  if (!_sg[4]) { const b=flat[gOff+4]; for(let j=0;j<5;j++){if(_st[j]===b){y++;_st[j]=255;break;}} }
  return y;
}

// =============================================================================
// SECTION 1: ANAGRAM SOLUTIONS
// Guesses must be anagrams of the target (same letter multiset) and score all 5
// yellows. The sequence must be column-distinct: at every position, each guess
// uses a different letter, so no yellow knowledge is ever violated.
// =============================================================================

function buildAnagramGroups(words) {
  const groups = new Map();
  for (const word of words) {
    const key = [...word].sort().join('');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(word);
  }
  return groups;
}

function combinations(arr, k) {
  const result = [];
  function helper(start, current) {
    if (current.length === k) { result.push([...current]); return; }
    const remaining = k - current.length;
    for (let i = start; i <= arr.length - remaining; i++) {
      current.push(arr[i]);
      helper(i + 1, current);
      current.pop();
    }
  }
  helper(0, []);
  return result;
}

function isColumnDistinct(words) {
  for (let p = 0; p < 5; p++) {
    const seen = new Set();
    for (const w of words) {
      if (seen.has(w[p])) return false;
      seen.add(w[p]);
    }
  }
  return true;
}

function findMaxColumnDistinctSubsets(words) {
  const maxTry = Math.min(words.length, 5);
  for (let size = maxTry; size >= 1; size--) {
    const valid = [];
    for (const combo of combinations(words, size)) {
      if (isColumnDistinct(combo)) valid.push(combo);
    }
    if (valid.length > 0) return { maxSize: size, subsets: valid };
  }
  return { maxSize: 0, subsets: [] };
}

function findAnagramSolutions(words) {
  const groups = buildAnagramGroups(words);
  let globalMax = 0;
  let allSolutions = [];

  for (const [, group] of groups) {
    const sortedGroup = [...group].sort();
    for (const target of sortedGroup) {
      const derangements = sortedGroup.filter(g => {
        if (g === target) return false;
        return score(g, target).every(c => c === 'yellow');
      });
      if (derangements.length === 0) continue;

      const { maxSize, subsets } = findMaxColumnDistinctSubsets(derangements);
      const total = maxSize * 5;
      if (total > globalMax) { globalMax = total; allSolutions = []; }
      if (total === globalMax) {
        for (const subset of subsets) allSolutions.push({ target, guesses: subset, total });
      }
    }
  }
  return { maxTotal: globalMax, solutions: allSolutions };
}

// =============================================================================
// SECTION 2: NON-ANAGRAM SOLUTIONS
// Guesses can be any valid words — not limited to anagrams of the target.
// Uses a greedy search: at each of 6 steps, pick the unused valid word with the
// most yellows against the target, where "valid" means no position uses a letter
// that already scored yellow there in a prior guess (the forbidden set).
//
// Theoretical ceiling: 5 positions × 4 non-target letter choices = 20 yellows.
// The anagram approach reaches 15. Non-anagram may close the gap.
// =============================================================================

function nonAnagramGreedySearch(words, flat) {
  const N = words.length;
  const MAX_GUESSES = 6;

  let globalMax = 0;
  let solutions = [];

  // Module-level scratch to avoid per-iteration allocation:
  // forbiddenMask[p * 26 + letter] = 1 iff letter is forbidden at position p
  const forbiddenMask = new Uint8Array(5 * 26);
  const usedFlags    = new Uint8Array(N);

  const t0 = perf.now();

  for (let ti = 0; ti < N; ti++) {
    const tOff = ti * 5;

    // Reset per-target state
    forbiddenMask.fill(0);
    usedFlags.fill(0);
    usedFlags[ti] = 1; // never guess the target itself

    let total = 0;
    const sequence = [];

    for (let g = 0; g < MAX_GUESSES; g++) {
      let bestGi = -1;
      let bestYellows = 0;

      let gOff = 0;
      for (let gi = 0; gi < N; gi++, gOff += 5) {
        if (usedFlags[gi]) continue;

        // Reject if any position uses a letter forbidden there by a prior yellow
        if (forbiddenMask[flat[gOff]]        ||
            forbiddenMask[26 + flat[gOff+1]] ||
            forbiddenMask[52 + flat[gOff+2]] ||
            forbiddenMask[78 + flat[gOff+3]] ||
            forbiddenMask[104+ flat[gOff+4]]) continue;

        const y = fastYellowCount(flat, gOff, tOff);
        if (y > bestYellows) { bestYellows = y; bestGi = gi; }
      }

      if (bestGi === -1 || bestYellows === 0) break;

      usedFlags[bestGi] = 1;
      total += bestYellows;

      // Full score for display + forbidden update
      const result = score(words[bestGi], words[ti]);
      sequence.push({ word: words[bestGi], yellows: bestYellows, result });

      const bOff = bestGi * 5;
      for (let p = 0; p < 5; p++) {
        if (result[p] === 'yellow') forbiddenMask[p * 26 + flat[bOff + p]] = 1;
      }
    }

    if (total > globalMax) { globalMax = total; solutions = []; }
    if (total === globalMax && total > 0) {
      solutions.push({ target: words[ti], sequence, total });
    }

    if (ti % 250 === 0 || ti === N - 1) {
      const elapsed = (perf.now() - t0) / 1000;
      const pct = (ti + 1) / N;
      const eta = pct > 0.001 ? (elapsed / pct - elapsed).toFixed(0) : '?';
      const filled = Math.round(pct * 30);
      const bar = chalk.green('#'.repeat(filled)) + chalk.dim('.'.repeat(30 - filled));
      process.stdout.write(
        `\r  [${bar}] ${(pct*100).toFixed(1)}%  best: ${chalk.yellow(globalMax)} yellows  ETA: ${eta}s   `
      );
    }
  }

  process.stdout.write('\n');
  return { maxTotal: globalMax, solutions };
}

// =============================================================================
// DISPLAY
// =============================================================================

const MAX_DISPLAY = 20;

function displayAnagramSection({ solutions, maxTotal }) {
  const allGreen  = new Array(5).fill('green');
  const allYellow = new Array(5).fill('yellow');

  const grouped = new Map();
  for (const { target, guesses } of solutions) {
    if (!grouped.has(target)) grouped.set(target, []);
    grouped.get(target).push(guesses);
  }

  console.log('');
  console.log(chalk.bold('═'.repeat(66)));
  console.log(chalk.bold.cyan('  ── ANAGRAM RESULTS ──'));
  console.log(chalk.dim('  Every guess is an anagram of the target (same letter set),'));
  console.log(chalk.dim('  scoring 5 yellows, with no letter reused at any position.'));
  console.log(chalk.bold('─'.repeat(66)));
  console.log(chalk.bold.green(`  Maximum: ${maxTotal} total yellows  (${maxTotal / 5} guesses × 5 each)`));
  console.log(chalk.bold(`  Targets: ${chalk.yellow(grouped.size)}  |  Solutions: ${chalk.yellow(solutions.length)}`));
  console.log(chalk.bold('═'.repeat(66)));
  console.log('');

  let n = 0;
  for (const [target, sets] of [...grouped.entries()].sort(([a],[b]) => a < b ? -1 : 1)) {
    n++;
    console.log(`  ${chalk.bold.white(`[${n}]`)} Target: ${renderWord(target, allGreen)}  ${chalk.dim(`(${sets.length} set${sets.length !== 1 ? 's' : ''})`)} `);
    console.log('');
    for (let s = 0; s < sets.length; s++) {
      const label = chalk.dim(`Set ${s + 1}:`);
      sets[s].forEach((w, i) => {
        console.log(`${i === 0 ? `    ${label} ` : '           '}${renderWord(w, allYellow)}`);
      });
      console.log('');
    }
  }
}

function displayNonAnagramSection({ solutions, maxTotal }) {
  console.log('');
  console.log(chalk.bold('═'.repeat(66)));
  console.log(chalk.bold.magenta('  ── NON-ANAGRAM RESULTS ──'));
  console.log(chalk.dim('  Guesses are any valid words (not limited to anagrams).'));
  console.log(chalk.dim('  Each guess respects all yellow knowledge from prior guesses.'));
  console.log(chalk.dim('  Found via greedy search: each step picks the highest-yellow'));
  console.log(chalk.dim('  valid word. Sequences shown in play order.'));
  console.log(chalk.bold('─'.repeat(66)));
  console.log(chalk.bold.green(`  Maximum: ${maxTotal} total yellows across up to 6 guesses`));
  console.log(chalk.bold(`  Targets achieving this: ${chalk.yellow(solutions.length)}`));
  if (solutions.length > MAX_DISPLAY) {
    console.log(chalk.dim(`  (Showing first ${MAX_DISPLAY} of ${solutions.length})`));
  }
  console.log(chalk.bold('═'.repeat(66)));
  console.log('');

  const toShow = solutions.slice(0, MAX_DISPLAY);
  for (let i = 0; i < toShow.length; i++) {
    const { target, sequence } = toShow[i];
    console.log(`  ${chalk.bold.white(`[${i + 1}]`)} Target: ${renderWord(target, new Array(5).fill('green'))}`);
    console.log('');
    let running = 0;
    for (let g = 0; g < sequence.length; g++) {
      const { word, yellows, result } = sequence[g];
      running += yellows;
      console.log(
        `    Guess ${g + 1}: ${renderWord(word, result)}  ` +
        chalk.yellow(`${yellows}Y`) +
        chalk.dim(`  (${running} total)`)
      );
    }
    console.log('');
  }

  console.log(chalk.bold('═'.repeat(66)));
}

// =============================================================================
// MAIN
// =============================================================================

async function main() {
  console.log(chalk.bold.cyan('\nWordle Maximum Yellow Squares — Full Analysis'));
  console.log(chalk.dim('─'.repeat(52)));
  console.log(chalk.dim('Constraint: no guess may place a letter at a position'));
  console.log(chalk.dim('already revealed yellow there in a prior guess.'));

  const words = await loadWords();
  const flat  = encodeWords(words);

  // --- Section 1: Anagram ---
  console.log(chalk.cyan('\n[1/2] Anagram solutions (column-distinct derangements)...\n'));
  const anagramResult = findAnagramSolutions(words);

  // --- Section 2: Non-anagram ---
  console.log(chalk.cyan('\n[2/2] Non-anagram greedy search (all words, 6 guesses)...\n'));
  const nonAnagramResult = nonAnagramGreedySearch(words, flat);

  // --- Display ---
  displayAnagramSection(anagramResult);
  displayNonAnagramSection(nonAnagramResult);
}

main().catch(err => {
  console.error(chalk.red('Error:'), err.message);
  process.exit(1);
});
