import { supabase } from "@/integrations/supabase/client";
import { WorkoutSummaryData } from "@/components/WorkoutSummaryCard";
import { Account, readForAccount, writeForAccount } from "@/lib/accountStorage";

const WORKOUTS_KEY = "smartfit_completed_workouts_v1";

/** `synced` is true once the account has the workout. Until then this device has the only copy. */
export type SavedWorkout = WorkoutSummaryData & { id: string; created_at?: string; synced?: boolean };

const oldest = (workouts: SavedWorkout[]) => workouts[workouts.length - 1]?.date;

const readLocal = (account: Account | null) => readForAccount<SavedWorkout[]>(WORKOUTS_KEY, account, oldest) ?? [];

const toRow = (workout: SavedWorkout, userId: string) => ({
  id: workout.id,
  user_id: userId,
  routine_name: workout.routineName,
  date: workout.date,
  duration: workout.duration,
  sets: workout.sets,
  volume: workout.volume,
  kcal: workout.kcal,
  muscle_groups: workout.muscleGroups,
  exercises: workout.exercises,
  personal_records_count: workout.personalRecordsCount,
  photo_url: workout.photoUrl,
  ...(workout.created_at && { created_at: workout.created_at }),
});

const fromRow = (row: any): SavedWorkout => ({
  id: row.id,
  routineName: row.routine_name,
  date: row.date,
  duration: row.duration,
  sets: row.sets,
  volume: row.volume,
  kcal: row.kcal,
  muscleGroups: row.muscle_groups || [],
  exercises: row.exercises || [],
  personalRecordsCount: row.personal_records_count || 0,
  photoUrl: row.photo_url,
  created_at: row.created_at,
  synced: true,
});

async function upload(workout: SavedWorkout, userId: string): Promise<boolean> {
  const { error } = await supabase
    .from("completed_workouts")
    .upsert(toRow(workout, userId), { onConflict: "id", ignoreDuplicates: true });
  if (error) console.error("Could not upload a workout:", error.message);
  return !error;
}

/** Newest first. Workouts that never reached the account are uploaded again, never dropped. */
export async function loadWorkouts(account: Account | null): Promise<SavedWorkout[]> {
  const local = readLocal(account);
  if (!account) return local;

  const { data, error } = await supabase
    .from("completed_workouts")
    .select("*")
    .eq("user_id", account.id)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    console.error("Could not load workouts:", error.message);
    return local;
  }

  const saved = data.map(fromRow);
  const savedIds = new Set(saved.map((workout) => workout.id));
  const waiting = local.filter((workout) => !workout.synced && !savedIds.has(workout.id));
  const retried = await Promise.all(
    waiting.map(async (workout) => ({ ...workout, synced: await upload(workout, account.id) }))
  );

  const all = [...retried, ...saved].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  writeForAccount(WORKOUTS_KEY, account, all);
  return all;
}

/** Keeps the workout on the device first, then sends it to the account. */
export async function saveWorkout(
  account: Account | null,
  data: WorkoutSummaryData
): Promise<{ workout: SavedWorkout; uploaded: boolean }> {
  const workout: SavedWorkout = {
    ...data,
    id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    synced: false,
  };
  writeForAccount(WORKOUTS_KEY, account, [workout, ...readLocal(account)]);
  if (!account) return { workout, uploaded: true };

  const uploaded = await upload(workout, account.id);
  if (uploaded) {
    workout.synced = true;
    writeForAccount(
      WORKOUTS_KEY,
      account,
      readLocal(account).map((w) => (w.id === workout.id ? workout : w))
    );
  }
  return { workout, uploaded };
}

/** Throws when the account still has the workout, so it does not come back as a surprise. */
export async function deleteWorkout(account: Account | null, id: string): Promise<void> {
  if (account) {
    const { error } = await supabase.from("completed_workouts").delete().eq("id", id);
    if (error) throw error;
  }
  writeForAccount(WORKOUTS_KEY, account, readLocal(account).filter((workout) => workout.id !== id));
}
