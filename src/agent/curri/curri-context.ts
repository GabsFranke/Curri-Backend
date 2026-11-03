import { z } from 'zod';

/** The runtime context of a Curri run, read by tools and middleware. */
export const curriContextSchema = z.object({
  userId: z.string(),
  sessionId: z.string(),
  taskId: z.string().optional(),
  cvId: z.string().optional(),
  cvName: z.string().optional(),
  templateId: z.string().optional(),
  jobTitle: z.string().optional(),
  companyName: z.string().optional(),
  jobDescription: z.string().optional(),
  jobPostUrl: z.string().optional(),
  items: z.array(z.any()).optional(),
});

export type CurriContext = z.infer<typeof curriContextSchema>;
