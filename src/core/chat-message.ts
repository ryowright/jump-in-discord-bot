/** A message someone wrote. Lives in memory only: never save or log its text. */
export interface ChatMessage {
  id: string;
  channelId: string;
  authorId: string;
  /** In milliseconds */
  sentAt: number;
  /** Empty for messages with only an image, sticker or forward */
  text: string;
  replyToId?: string;
  /** True when someone started a thread from it */
  hasThread?: true;
  mentionedUserIds: string[];
  reactionCount: number;
}

/** When someone joined, in milliseconds. Never treat "unknown" as a newcomer. */
export type JoinDate = number | 'left' | 'unknown';
