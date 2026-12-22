export type DiffLine = {
  type: "same" | "add" | "remove";
  text: string;
  oldLine?: number;
  newLine?: number;
};

export function computeLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, "\n").split("\n");
  const b = after.replace(/\r\n/g, "\n").split("\n");
  const m = a.length;
  const n = b.length;

  // Guard huge prompts with a fast prefix/suffix trim before LCS matrix
  let start = 0;
  while (start < m && start < n && a[start] === b[start]) start++;

  let endA = m - 1;
  let endB = n - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }

  const out: DiffLine[] = [];
  for (let i = 0; i < start; i++) {
    out.push({ type: "same", text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  const midM = endA - start + 1;
  const midN = endB - start + 1;

  if (midM > 0 || midN > 0) {
    if (midM * midN <= 160_000) {
      const dp = new Uint32Array((midM + 1) * (midN + 1));
      const stride = midN + 1;
      for (let i = midM - 1; i >= 0; i--) {
        for (let j = midN - 1; j >= 0; j--) {
          if (a[start + i] === b[start + j]) {
            dp[i * stride + j] = dp[(i + 1) * stride + (j + 1)] + 1;
          } else {
            const down = dp[(i + 1) * stride + j];
            const right = dp[i * stride + (j + 1)];
            dp[i * stride + j] = down >= right ? down : right;
          }
        }
      }
      let i = 0;
      let j = 0;
      while (i < midM && j < midN) {
        if (a[start + i] === b[start + j]) {
          out.push({
            type: "same",
            text: a[start + i],
            oldLine: start + i + 1,
            newLine: start + j + 1,
          });
          i++;
          j++;
        } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
          out.push({
            type: "remove",
            text: a[start + i],
            oldLine: start + i + 1,
          });
          i++;
        } else {
          out.push({
            type: "add",
            text: b[start + j],
            newLine: start + j + 1,
          });
          j++;
        }
      }
      while (i < midM) {
        out.push({
          type: "remove",
          text: a[start + i],
          oldLine: start + i + 1,
        });
        i++;
      }
      while (j < midN) {
        out.push({
          type: "add",
          text: b[start + j],
          newLine: start + j + 1,
        });
        j++;
      }
    } else {
      for (let i = start; i <= endA; i++) {
        out.push({ type: "remove", text: a[i], oldLine: i + 1 });
      }
      for (let j = start; j <= endB; j++) {
        out.push({ type: "add", text: b[j], newLine: j + 1 });
      }
    }
  }

  for (let i = endA + 1, j = endB + 1; i < m && j < n; i++, j++) {
    out.push({ type: "same", text: a[i], oldLine: i + 1, newLine: j + 1 });
  }

  return out;
}

export function summarizeDiff(lines: DiffLine[]) {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.type === "add") added++;
    if (line.type === "remove") removed++;
  }
  return { added, removed };
}
