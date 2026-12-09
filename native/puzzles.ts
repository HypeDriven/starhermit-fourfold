import { files } from "starhermit:engine";

export interface PuzzleMove {
  col: number;
  reply: number | null;
  next?: PuzzleMove[];
}
export interface Puzzle {
  id: string;
  drops: number;
  preset: number[];
  plan: PuzzleMove[];
}
export const PUZZLE_PAGE_SIZE = 24;
let deck: Puzzle[] | undefined;
export function puzzles(): readonly Puzzle[] {
  return deck ??= files.readJson("assets/puzzles.json") as unknown as Puzzle[];
}
