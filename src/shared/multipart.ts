import type { File as FormidableFile } from "formidable";

const fileOrder = new WeakMap<FormidableFile, number>();
let nextFileOrder = 0;

export function recordMultipartFile(file: FormidableFile): void {
  fileOrder.set(file, nextFileOrder++);
}

export function orderMultipartFiles(files: FormidableFile[]): FormidableFile[] {
  return [...files].sort((left, right) => (fileOrder.get(left) ?? 0) - (fileOrder.get(right) ?? 0));
}
