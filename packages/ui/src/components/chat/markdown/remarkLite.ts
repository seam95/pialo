import type { Processor } from 'unified';
import type { Code, Construct, Effects, State, Tokenizer } from 'micromark-util-types';
import type { Extension } from 'mdast-util-from-markdown';
import type {} from 'remark-parse';
import { remarkMathCompatibility } from './remarkMathCompatibility';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    ocBlockMath: 'ocBlockMath';
    ocBlockMathFence: 'ocBlockMathFence';
    ocBlockMathValue: 'ocBlockMathValue';
    ocDoubleDollarMath: 'ocDoubleDollarMath';
  }
}

export function remarkLiteralText(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    disable: { null: ['htmlFlow', 'htmlText', 'characterReference'] },
  });
}

const isLineEnding = (code: Code): boolean => code !== null && code <= -3;
const isSpace = (code: Code): boolean => code === 32 || code === 9 || code === -2 || code === -1;

const consumeSpaces = (effects: Effects, next: State): State => {
  const step: State = (code) => {
    if (isSpace(code)) {
      effects.consume(code);
      return step;
    }
    return next(code);
  };
  return step;
};

const tokenizeBlockMath: Tokenizer = function (effects, ok, nok) {
  const isInterrupt = () => Boolean(this.interrupt);
  const isLazyLine = () => Boolean(this.parser.lazy[this.now().line]);
  let openCount = 0;

  const start: State = (code) => {
    if (code !== 36) return nok(code);
    effects.enter('ocBlockMath');
    effects.enter('ocBlockMathFence');
    return openSequence(code);
  };
  const openSequence: State = (code) => {
    if (code === 36) {
      openCount += 1;
      effects.consume(code);
      return openSequence;
    }
    if (openCount < 2) return nok(code);
    return consumeSpaces(effects, meta)(code);
  };
  const meta: State = (code) => {
    if (code === null || isLineEnding(code)) return afterOpenFence(code);
    if (code === 36) return nok(code);
    effects.consume(code);
    return meta;
  };
  const afterOpenFence: State = (code) => {
    effects.exit('ocBlockMathFence');
    if (isInterrupt()) return ok(code);
    return effects.attempt(nonLazyContinuation, beforeLine, done)(code);
  };
  const nonLazyContinuation: Construct = {
    partial: true,
    tokenize(closeEffects, closeOk, closeNok) {
      return (code) => {
        if (code === null) return closeOk(code);
        if (!isLineEnding(code)) return closeNok(code);
        closeEffects.enter('lineEnding');
        closeEffects.consume(code);
        closeEffects.exit('lineEnding');
        return (nextCode) => (isLazyLine() ? closeNok(nextCode) : closeOk(nextCode));
      };
    },
  };
  const closingFence: Construct = {
    partial: true,
    tokenize(closeEffects, closeOk, closeNok) {
      let closeCount = 0;
      const afterSpaces: State = (code) => {
        if (code !== 36) return closeNok(code);
        closeEffects.enter('ocBlockMathFence');
        return sequence(code);
      };
      const sequence: State = (code) => {
        if (code === 36) {
          closeCount += 1;
          closeEffects.consume(code);
          return sequence;
        }
        if (closeCount < openCount) return closeNok(code);
        return consumeSpaces(closeEffects, end)(code);
      };
      const end: State = (code) => {
        if (code === null || isLineEnding(code)) {
          closeEffects.exit('ocBlockMathFence');
          return closeOk(code);
        }
        return closeNok(code);
      };
      return consumeSpaces(closeEffects, afterSpaces);
    },
  };
  const beforeLine: State = (code) => effects.attempt(closingFence, done, contentStart)(code);
  const contentStart: State = (code) => {
    if (code === null) return done(code);
    if (isLineEnding(code)) return effects.attempt(nonLazyContinuation, beforeLine, done)(code);
    effects.enter('ocBlockMathValue');
    return content(code);
  };
  const content: State = (code) => {
    if (code === null || isLineEnding(code)) {
      effects.exit('ocBlockMathValue');
      return contentStart(code);
    }
    effects.consume(code);
    return content;
  };
  const done: State = (code) => {
    effects.exit('ocBlockMath');
    return ok(code);
  };

  return start;
};

const tokenizeDoubleDollarMath: Tokenizer = function (effects, ok, nok) {
  const previous = this.previous;
  let openCount = 0;
  let closeCount = 0;
  let hasContent = false;

  const start: State = (code) => {
    if (code !== 36 || previous === 92) return nok(code);
    effects.enter('ocDoubleDollarMath');
    return openSequence(code);
  };
  const openSequence: State = (code) => {
    if (code === 36) {
      openCount += 1;
      effects.consume(code);
      return openSequence;
    }
    if (openCount < 2) return nok(code);
    return inside(code);
  };
  const inside: State = (code) => {
    if (code === null) return nok(code);
    if (code === 36) {
      closeCount = 0;
      return closeSequence(code);
    }
    hasContent = true;
    if (isLineEnding(code)) {
      effects.enter('lineEnding');
      effects.consume(code);
      effects.exit('lineEnding');
      return inside;
    }
    effects.consume(code);
    return inside;
  };
  const closeSequence: State = (code) => {
    if (code === 36) {
      closeCount += 1;
      effects.consume(code);
      return closeSequence;
    }
    if (hasContent && closeCount === openCount) {
      effects.exit('ocDoubleDollarMath');
      return ok(code);
    }
    hasContent = true;
    return inside(code);
  };
  return start;
};

const blockMathConstruct: Construct = {
  name: 'ocBlockMath',
  tokenize: tokenizeBlockMath,
  concrete: true,
};

const doubleDollarConstruct: Construct = {
  name: 'ocDoubleDollarMath',
  tokenize: tokenizeDoubleDollarMath,
};

const doubleDollarFromMarkdown: Extension = {
  enter: {
    ocBlockMath(token) {
      this.enter({ type: 'math', value: '' }, token);
    },
    ocDoubleDollarMath(token) {
      this.enter({ type: 'inlineMath', value: '' }, token);
    },
  },
  exit: {
    ocBlockMath(token) {
      const node = this.stack[this.stack.length - 1];
      if (node.type === 'math') node.value = this.sliceSerialize(token);
      this.exit(token);
    },
    ocDoubleDollarMath(token) {
      const node = this.stack[this.stack.length - 1];
      if (node.type === 'inlineMath') node.value = this.sliceSerialize(token);
      this.exit(token);
    },
  },
};

export function remarkMathSyntaxOnly(this: Processor) {
  const data = this.data();
  (data.micromarkExtensions ??= []).push({
    flow: { 36: blockMathConstruct },
    text: { 36: doubleDollarConstruct },
  });
  (data.fromMarkdownExtensions ??= []).push(doubleDollarFromMarkdown);
  return remarkMathCompatibility.call(this);
}
