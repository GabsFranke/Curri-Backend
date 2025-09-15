import { z } from 'zod';

export const ListAllStylesDtoSchema = z.object({});

export type ListAllStylesDto = z.infer<typeof ListAllStylesDtoSchema>;
