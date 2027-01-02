import type { FormState } from "@/lib/form-state";

// What the record-source actions hand back. Beyond the shared form state, reading a sample
// returns its columns, an upload returns the figure it read, and an export with renamed
// columns names them.

export type SampleState =
  | FormState
  | { status: "columns"; headers: string[]; values: Record<string, string[]>; rows: number };

export type UploadState =
  | FormState
  | { status: "error"; error: "missingColumns"; columns: string[] }
  | { status: "uploaded"; valueText: string; met: boolean | null; rows: number; skipped: number };
