import type { z } from "zod";
import { developerSchema } from "../schemas/developer.js";

export type DeveloperResult = z.infer<
  typeof developerSchema
>;
