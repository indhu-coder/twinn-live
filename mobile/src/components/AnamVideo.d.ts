import type { ComponentType } from "react";

export type AnamTalkRequest = { key: string; text: string } | null;

export declare const AnamVideo: ComponentType<{
  authToken: string;
  showId?: string;
  purpose: "preview" | "view";
  active: boolean;
  talkRequest: AnamTalkRequest;
  voiceOff?: boolean;
  posterUrl?: string;
  onEnded?: (reason: string) => void;
}>;
