import { useId } from "react";
import { Model } from "./index";
import { modelBrands } from "./modelBrands";

const mappings = modelBrands.map(({ keywords, render }) => ({
  patterns: keywords.map(keyword => new RegExp(keyword, "i")), render,
}));

export function findModelBrand(model: string) {
  return mappings.find(({ patterns }) => patterns.some(pattern => pattern.test(model)));
}

export function ModelIcon({ model }: { model: string }) {
  const id = useId();
  return findModelBrand(model)?.render(id) ?? <Model size={16} />;
}
