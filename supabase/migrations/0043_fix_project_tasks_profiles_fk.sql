-- Fix PostgREST relationship between project_tasks and public.profiles
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'project_tasks_assigned_to_fkey'
  ) THEN
    ALTER TABLE public.project_tasks
      ADD CONSTRAINT project_tasks_assigned_to_fkey
      FOREIGN KEY (primary_assignee_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'project_tasks_reviewer_id_fkey'
  ) THEN
    ALTER TABLE public.project_tasks
      ADD CONSTRAINT project_tasks_reviewer_id_fkey
      FOREIGN KEY (reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
