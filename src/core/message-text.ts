const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

/** Code, links (but not a "?" after one), and Discord's codes for mentions, custom emoji and dates */
const NOT_WORDS = /```[\s\S]*?```|`[^`]*`|https?:\/\/\S*[^\s?]|<(?:@[!&]?|#|a?:\w+:|t:|id:|\/[^:<>]+:)[^<>]*>/gi;

const QUESTION_MARK = /[?？؟]/;

/** Common ways to ask something in English without a question mark */
const QUESTION_ANYWHERE =
  /\b(?:any(?:one|body) (?:know|want|have|got|here|else|tried|up|down|able|on)|(?:does|do|did|has|have|is|can|could|would|will) (?:any|some)(?:one|body)|wondering (?:if|how|what|why|where|when))\b/i;
const QUESTION_OPENING =
  /(?:^|[.!,\n])[^\S\n]*(?:(?:hey|hi|hello|yo|so|ok|okay|and|but|also|guys|all)\s+)*(?:(?:what|who|where|when|why|how)(?:['’]?s| is| are| do| does| did| can| could| should| would| to| much| many| long)|which|(?:does|do|did|is|are|has|have|can|could|should|would|will) (?:you|i|we|they|this|that|it|the|there)|any (?:tips|advice|ideas?|recommendations|recs|suggestions|chance|way)) /i;

/** Counts words in any language, including those written without spaces. */
export function countWords(text: string): number {
  return [...segmenter.segment(text.replace(NOT_WORDS, ' '))].filter(({ isWordLike }) => isWordLike).length;
}

/** A rough guess that lets through too much rather than too little. Without a "?", it only knows English. */
export function looksLikeQuestion(text: string): boolean {
  const words = text.replace(NOT_WORDS, ' ');
  return QUESTION_MARK.test(words) || QUESTION_ANYWHERE.test(words) || QUESTION_OPENING.test(words);
}
