/// Mirrors api/Domain/ProgramLimits.cs. An ordinary week has seven days, but a program printed on a
/// longer asynchronous cycle (a ten-day Push/Pull/Legs/Arms rotation) keeps the week its source prints.
export const MAX_DAYS_PER_WEEK = 14;

/// How much one workout and one exercise hold, as the server checks them.
export const MAX_EXERCISES_PER_WORKOUT = 40;
export const MAX_SETS_PER_EXERCISE = 24;
