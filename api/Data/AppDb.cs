using Microsoft.EntityFrameworkCore;
using Workout.Api.Domain;

namespace Workout.Api.Data;

public sealed class AppDb(DbContextOptions<AppDb> options) : DbContext(options)
{
    public Guid? CurrentUser { get; set; }
    public bool MaintenanceAccess { get; set; }
    public DbSet<ResourceGeneration> ResourceGenerations => Set<ResourceGeneration>();
    public DbSet<TrainingReadModel> TrainingReadModels => Set<TrainingReadModel>();
    public DbSet<PersonalApiToken> PersonalApiTokens => Set<PersonalApiToken>();
    public DbSet<AppUser> Users => Set<AppUser>();
    public DbSet<AuthSession> Sessions => Set<AuthSession>();
    public DbSet<Exercise> Exercises => Set<Exercise>();
    public DbSet<CustomExercise> CustomExercises => Set<CustomExercise>();
    public DbSet<ExerciseLoadSetting> ExerciseLoadSettings => Set<ExerciseLoadSetting>();
    public DbSet<EquipmentLoadDefault> EquipmentLoadDefaults => Set<EquipmentLoadDefault>();
    public DbSet<GymProfile> GymProfiles => Set<GymProfile>();
    public DbSet<ExerciseAlias> Aliases => Set<ExerciseAlias>();
    public DbSet<ExerciseNameChoice> ExerciseNameChoices => Set<ExerciseNameChoice>();
    public DbSet<TrainingProgram> Programs => Set<TrainingProgram>();
    public DbSet<ProgramPhase> ProgramPhases => Set<ProgramPhase>();
    public DbSet<ProgramSkip> ProgramSkips => Set<ProgramSkip>();
    public DbSet<ProgramRun> ProgramRuns => Set<ProgramRun>();
    public DbSet<ProgramDayProgress> ProgramDayProgresses => Set<ProgramDayProgress>();
    public DbSet<WorkoutTemplate> Templates => Set<WorkoutTemplate>();
    public DbSet<TemplateExercise> TemplateExercises => Set<TemplateExercise>();
    public DbSet<WorkoutSession> Workouts => Set<WorkoutSession>();
    public DbSet<PreparedWorkout> PreparedWorkouts => Set<PreparedWorkout>();
    public DbSet<WorkoutPlanReview> WorkoutPlanReviews => Set<WorkoutPlanReview>();
    public DbSet<SessionExercise> SessionExercises => Set<SessionExercise>();
    public DbSet<CompletedSet> Sets => Set<CompletedSet>();
    public DbSet<ExerciseProgress> Progress => Set<ExerciseProgress>();
    public DbSet<ExerciseSessionSummary> ExerciseSessionSummaries => Set<ExerciseSessionSummary>();
    public DbSet<ExerciseSessionRepBest> ExerciseSessionRepBests => Set<ExerciseSessionRepBest>();
    public DbSet<ExerciseSummaryPending> PendingExerciseSummaries => Set<ExerciseSummaryPending>();
    public DbSet<ExerciseHistoryClear> ExerciseHistoryClears => Set<ExerciseHistoryClear>();
    public DbSet<AiImport> Imports => Set<AiImport>();
    public DbSet<AiUsage> Usage => Set<AiUsage>();
    public DbSet<MutationReceipt> Receipts => Set<MutationReceipt>();
    public DbSet<NutritionContextCache> NutritionContexts => Set<NutritionContextCache>();
    public DbSet<IntegrationGrant> IntegrationGrants => Set<IntegrationGrant>();
    public DbSet<ExerciseSubstitution> ExerciseSubstitutions => Set<ExerciseSubstitution>();
    public DbSet<GoogleHealthConnection> GoogleHealthConnections => Set<GoogleHealthConnection>();
    public DbSet<GoogleHealthOAuthState> GoogleHealthOAuthStates => Set<GoogleHealthOAuthState>();
    public DbSet<GoogleHealthWorkoutSyncWork> GoogleHealthWorkoutSyncWork => Set<GoogleHealthWorkoutSyncWork>();
    public DbSet<WorkoutPushDevice> WorkoutPushDevices => Set<WorkoutPushDevice>();
    public DbSet<WorkoutRestAlertSchedule> WorkoutRestAlertSchedules => Set<WorkoutRestAlertSchedule>();
    public DbSet<WatchDevice> WatchDevices => Set<WatchDevice>();
    public DbSet<WatchPairing> WatchPairings => Set<WatchPairing>();
    public DbSet<AiConversation> AiConversations => Set<AiConversation>();
    public DbSet<AiConversationTurn> AiConversationTurns => Set<AiConversationTurn>();

    protected override void ConfigureConventions(ModelConfigurationBuilder conventions)
    {
        if (Database.IsSqlite()) SqliteUtcDateTimes.Apply(conventions);
    }

    protected override void OnModelCreating(ModelBuilder m)
    {
        m.Entity<ResourceGeneration>().HasKey(x => x.UserId);
        m.Entity<ResourceGeneration>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<ResourceGeneration>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        m.Entity<TrainingReadModel>().HasKey(x => new { x.UserId, x.Kind, x.SourceId });
        m.Entity<TrainingReadModel>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<TrainingReadModel>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        ConfigureExerciseSummaries(m);
        m.Entity<AppUser>().Property(x => x.DisplayName).HasMaxLength(120);
        m.Entity<AppUser>().Property(x => x.Unit).HasDefaultValue("kg");
        m.Entity<AppUser>().Property(x => x.Theme).HasDefaultValue("dark");
        m.Entity<AppUser>().Property(x => x.RestSeconds).HasDefaultValue(90);
        m.Entity<AppUser>().Property(x => x.RestAlerts).HasDefaultValue(true);
        m.Entity<AppUser>().Property(x => x.TrackRir).HasDefaultValue(true);
        var personalToken = m.Entity<PersonalApiToken>();
        personalToken.HasQueryFilter(x => x.UserId == CurrentUser);
        personalToken.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        personalToken.HasIndex(x => x.Hash).IsUnique();
        personalToken.HasIndex(x => x.ExpiresAt);
        personalToken.Property(x => x.Name).HasMaxLength(80);
        personalToken.Property(x => x.Hash).HasMaxLength(64);
        personalToken.Property(x => x.CanCreatePrograms).HasDefaultValue(false);
        m.Entity<AppUser>().HasIndex(x => x.IdentitySubject).IsUnique();
        m.Entity<AppUser>().ToTable("Users", t =>
        {
            t.HasCheckConstraint("CK_Users_Unit", "\"Unit\" IN ('kg','lb')");
            t.HasCheckConstraint("CK_Users_Theme", "\"Theme\" IN ('dark','light')");
            t.HasCheckConstraint("CK_Users_RestSeconds", "\"RestSeconds\" >= 0 AND \"RestSeconds\" <= 600");
        });

        m.Entity<AuthSession>().HasKey(x => x.Hash);
        m.Entity<AuthSession>().HasIndex(x => x.Expires);
        m.Entity<AuthSession>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

        // The catalog is global: no tenant filter, and users never write it.
        m.Entity<Exercise>().HasIndex(x => x.Slug).IsUnique();
        m.Entity<Exercise>().Property(x => x.Slug).HasMaxLength(120);
        m.Entity<Exercise>().Property(x => x.Name).HasMaxLength(160);
        // Sentinel -1 lets explicit LoadStepKg = 0 persist instead of EF treating 0 as unset and using 2.5.
        m.Entity<Exercise>().Property(x => x.LoadStepKg).HasDefaultValue(2.5).HasSentinel(-1);
        m.Entity<Exercise>().Property(x => x.LoadModel).HasDefaultValue("external");
        m.Entity<Exercise>().Property(x => x.WeightBasis).HasMaxLength(16).HasDefaultValue(WeightBases.Total);
        m.Entity<Exercise>().ToTable("Exercises", t =>
            t.HasCheckConstraint("CK_Exercises_WeightBasis", "\"WeightBasis\" IN ('total','per_side')"));
        m.Entity<Exercise>().Property(x => x.Category).HasDefaultValue(ExerciseCategories.FreeWeights);
        m.Entity<Exercise>().Property(x => x.SecondaryMusclesJson).HasDefaultValue("[]");
        m.Entity<Exercise>().Property(x => x.MovementPattern).HasDefaultValue("");
        m.Entity<Exercise>().Property(x => x.RequiresJson).HasDefaultValue("[]");
        m.Entity<Exercise>().Property(x => x.TrackingMode).HasMaxLength(16).HasDefaultValue(TrackingModes.Reps);
        m.Entity<Exercise>().ToTable("Exercises", t =>
        {
            t.HasCheckConstraint("CK_Exercises_TrackingMode", "\"TrackingMode\" IN ('reps','duration')");
            t.HasCheckConstraint("CK_Exercises_LoadStep", "\"LoadStepKg\" >= 0 AND \"LoadStepKg\" <= 50");
            t.HasCheckConstraint("CK_Exercises_LoadModel", "\"LoadModel\" IN ('external','full_bodyweight','bodyweight_context_only','reps_only')");
            t.HasCheckConstraint("CK_Exercises_Category", "\"Category\" IN ('Free Weights','Machine','Body Weight','Bands')");
        });
        Configure<CustomExercise>(m);
        Configure<GymProfile>(m);
        m.Entity<GymProfile>().Property(x => x.Name).HasMaxLength(GymProfileLimits.NameLength);
        m.Entity<GymProfile>().Property(x => x.MissingEquipmentJson).HasDefaultValue("[]");
        m.Entity<GymProfile>().Property(x => x.ExerciseOverridesJson).HasDefaultValue("{}");
        Configure<ExerciseNameChoice>(m);
        m.Entity<ExerciseNameChoice>().Property(x => x.NameKey).HasMaxLength(ExerciseNameChoiceLimits.NameKeyLength);
        m.Entity<ExerciseNameChoice>().HasIndex(x => new { x.UserId, x.NameKey }).IsUnique();
        m.Entity<ExerciseNameChoice>().ToTable("ExerciseNameChoices");
        Configure<ExerciseLoadSetting>(m);
        // Id is the exercise; each gym keeps its own rule for it.
        m.Entity<ExerciseLoadSetting>().HasKey(x => new { x.UserId, x.GymProfileId, x.Id });
        m.Entity<ExerciseLoadSetting>().HasOne<GymProfile>().WithMany().HasForeignKey(x => new { x.UserId, x.GymProfileId })
            .OnDelete(DeleteBehavior.Cascade);
        m.Entity<ExerciseLoadSetting>().ToTable("ExerciseLoadSettings", t =>
        {
            t.HasCheckConstraint("CK_ExerciseLoadSettings_Step", "\"LoadStepKg\" IS NULL OR (\"LoadStepKg\" >= 0 AND \"LoadStepKg\" <= 50)");
            t.HasCheckConstraint("CK_ExerciseLoadSettings_OneRule", OneRule());
            t.HasCheckConstraint("CK_ExerciseLoadSettings_LoadStepUnit", StepUnit());
        });
        Configure<EquipmentLoadDefault>(m);
        m.Entity<EquipmentLoadDefault>().Property(x => x.Equipment).HasMaxLength(40);
        m.Entity<EquipmentLoadDefault>().HasIndex(x => new { x.UserId, x.GymProfileId, x.Equipment }).IsUnique();
        m.Entity<EquipmentLoadDefault>().HasOne<GymProfile>().WithMany().HasForeignKey(x => new { x.UserId, x.GymProfileId })
            .OnDelete(DeleteBehavior.Cascade);
        m.Entity<EquipmentLoadDefault>().ToTable("EquipmentLoadDefaults", t =>
        {
            t.HasCheckConstraint("CK_EquipmentLoadDefaults_Step", "\"LoadStepKg\" IS NULL OR (\"LoadStepKg\" >= 0 AND \"LoadStepKg\" <= 50)");
            t.HasCheckConstraint("CK_EquipmentLoadDefaults_OneRule", OneRule());
            t.HasCheckConstraint("CK_EquipmentLoadDefaults_LoadStepUnit", StepUnit());
        });
        m.Entity<CustomExercise>().Property(x => x.Name).HasMaxLength(160);
        m.Entity<CustomExercise>().Property(x => x.LoadStepKg).HasDefaultValue(2.5).HasSentinel(-1);
        m.Entity<CustomExercise>().Property(x => x.LoadStepUnit).HasDefaultValue(WeightUnits.Kg);
        m.Entity<ExerciseLoadSetting>().Property(x => x.LoadStepUnit).HasDefaultValue(WeightUnits.Kg);
        m.Entity<EquipmentLoadDefault>().Property(x => x.LoadStepUnit).HasDefaultValue(WeightUnits.Kg);
        m.Entity<CustomExercise>().Property(x => x.LoadModel).HasDefaultValue("external");
        m.Entity<CustomExercise>().Property(x => x.WeightBasis).HasMaxLength(16).HasDefaultValue(WeightBases.Total);
        m.Entity<CustomExercise>().ToTable("CustomExercises", t =>
            t.HasCheckConstraint("CK_CustomExercises_WeightBasis", "\"WeightBasis\" IN ('total','per_side')"));
        m.Entity<CustomExercise>().Property(x => x.Category).HasDefaultValue(ExerciseCategories.FreeWeights);
        m.Entity<CustomExercise>().Property(x => x.SecondaryMusclesJson).HasDefaultValue("[]");
        m.Entity<CustomExercise>().Property(x => x.TrackingMode).HasMaxLength(16).HasDefaultValue(TrackingModes.Reps);
        m.Entity<CustomExercise>().ToTable("CustomExercises", t =>
        {
            t.HasCheckConstraint("CK_CustomExercises_TrackingMode", "\"TrackingMode\" IN ('reps','duration')");
            t.HasCheckConstraint("CK_CustomExercises_LoadStep", "\"LoadStepKg\" >= 0 AND \"LoadStepKg\" <= 50");
            t.HasCheckConstraint("CK_CustomExercises_LoadStepUnit", StepUnit());
            t.HasCheckConstraint("CK_CustomExercises_LoadModel", "\"LoadModel\" IN ('external','full_bodyweight','bodyweight_context_only','reps_only')");
            t.HasCheckConstraint("CK_CustomExercises_Category", "\"Category\" IN ('Free Weights','Machine','Body Weight','Bands')");
        });
        m.Entity<CustomExercise>().HasIndex(x => new { x.UserId, x.Name }).IsUnique();
        m.Entity<ExerciseAlias>().HasIndex(x => x.Normalized).IsUnique();
        m.Entity<ExerciseAlias>().HasOne<Exercise>().WithMany().HasForeignKey(x => x.ExerciseId).OnDelete(DeleteBehavior.Cascade);

        Configure<TrainingProgram>(m); Configure<ProgramPhase>(m); Configure<ProgramSkip>(m); Configure<ProgramRun>(m);
        Configure<ProgramDayProgress>(m); Configure<WorkoutTemplate>(m); Configure<TemplateExercise>(m);
        Configure<WorkoutSession>(m); Configure<SessionExercise>(m); Configure<CompletedSet>(m); Configure<ExerciseSubstitution>(m); Configure<AiImport>(m);
        Configure<PreparedWorkout>(m);
        m.Entity<PreparedWorkout>().HasIndex(row => row.ExpiresAt);
        Configure<WorkoutPlanReview>(m);
        m.Entity<WorkoutPlanReview>().HasIndex(row => row.CreatedAt);
        m.Entity<WorkoutPlanReview>().HasOne<WorkoutSession>().WithMany().HasForeignKey(row => new { row.UserId, row.Id }).OnDelete(DeleteBehavior.Cascade);
        Configure<WatchDevice>(m);
        m.Entity<WatchDevice>().Property(x => x.DeviceId).HasMaxLength(200);
        m.Entity<WatchDevice>().Property(x => x.DeviceName).HasMaxLength(120);
        m.Entity<WatchDevice>().Property(x => x.TokenHash).HasMaxLength(64);
        m.Entity<WatchDevice>().HasIndex(x => x.TokenHash).IsUnique();
        m.Entity<WatchDevice>().HasIndex(x => x.DeviceId).IsUnique();
        m.Entity<WatchDevice>().HasIndex(x => new { x.UserId, x.RevokedAt, x.ExpiresAt });
        m.Entity<WatchPairing>().HasKey(x => x.Id);
        m.Entity<WatchPairing>().Property(x => x.DeviceId).HasMaxLength(200);
        m.Entity<WatchPairing>().Property(x => x.DeviceName).HasMaxLength(120);
        m.Entity<WatchPairing>().Property(x => x.PairingCodeHash).HasMaxLength(64);
        m.Entity<WatchPairing>().Property(x => x.DeviceTokenHash).HasMaxLength(64);
        m.Entity<WatchPairing>().HasIndex(x => x.ExpiresAt);
        m.Entity<WatchPairing>().HasIndex(x => x.PairingCodeHash);
        m.Entity<WorkoutSession>().Property(x => x.PausedSeconds).HasDefaultValue(0L);
        m.Entity<WorkoutSession>().Property(x => x.RestStatus).HasDefaultValue(WorkoutRestStatus.Idle);
        m.Entity<WorkoutSession>().ToTable("Workouts", t =>
            t.HasCheckConstraint("CK_Workouts_RestStatus", "\"RestStatus\" IN ('idle','running','paused','elapsed')"));
        Configure<ExerciseProgress>(m); Configure<ExerciseHistoryClear>(m); Configure<NutritionContextCache>(m); Configure<IntegrationGrant>(m);
        m.Entity<ExerciseHistoryClear>().HasIndex(x => new { x.UserId, x.ExerciseId, x.ClearedAt });
        m.Entity<ExerciseHistoryClear>().Property(x => x.NameSnapshot).HasMaxLength(160);
        m.Entity<IntegrationGrant>().HasIndex(x => new { x.UserId, x.Peer }).IsUnique();
        m.Entity<NutritionContextCache>().HasIndex(x => x.UserId).IsUnique();
        m.Entity<SessionExercise>().Property(x => x.LoadModel).HasDefaultValue(LoadModels.External);
        m.Entity<CompletedSet>().Property(x => x.ResistanceMode).HasDefaultValue(ResistanceModes.External);
        m.Entity<CompletedSet>().Property(x => x.Rir).HasMaxLength(2);

        // One active program and one active workout per user, enforced by the database.
        m.Entity<TrainingProgram>().HasIndex(x => x.UserId).IsUnique().HasFilter("\"Active\"").HasDatabaseName("IX_Programs_ActivePerUser");
        m.Entity<TrainingProgram>().Property(x => x.LifecycleStatus).HasDefaultValue(ProgramLifecycle.Standby);
        m.Entity<TrainingProgram>().ToTable("Programs", t => t.HasCheckConstraint("CK_Programs_Lifecycle", "\"LifecycleStatus\" IN ('standby','active','completed')"));
        m.Entity<ProgramPhase>().HasIndex(x => new { x.UserId, x.ProgramId, x.Position }).IsUnique();
        m.Entity<ProgramPhase>().HasIndex(x => new { x.UserId, x.ProgramId, x.WeekFrom, x.WeekTo });
        m.Entity<ProgramSkip>().HasIndex(x => new { x.UserId, x.ProgramId, x.TemplateId }).IsUnique();
        m.Entity<ProgramRun>().HasIndex(x => new { x.UserId, x.ProgramId, x.Number }).IsUnique();
        m.Entity<ProgramRun>().HasIndex(x => new { x.UserId, x.ProgramId, x.CompletedAt });
        m.Entity<ProgramDayProgress>().HasIndex(x => new { x.UserId, x.RunId, x.Week, x.Attempt, x.TemplateId }).IsUnique();
        m.Entity<ProgramDayProgress>().HasIndex(x => new { x.UserId, x.ProgramId, x.RunId, x.Week, x.Attempt });
        m.Entity<WorkoutSession>().HasIndex(x => x.UserId).IsUnique().HasFilter("\"Active\"").HasDatabaseName("IX_Workouts_ActivePerUser");
        m.Entity<WorkoutSession>().HasIndex(x => new { x.UserId, x.ProgramDayProgressId });
        m.Entity<WorkoutTemplate>().HasIndex(x => new { x.UserId, x.ProgramId, x.Week, x.Position });
        m.Entity<WorkoutTemplate>().HasIndex(x => x.UserId).IsUnique().HasFilter("\"Active\"").HasDatabaseName("IX_Templates_ActivePerUser");
        m.Entity<WorkoutTemplate>().ToTable("Templates", t => t.HasCheckConstraint("CK_Templates_ActiveStandalone",
            "NOT \"Active\" OR \"ProgramId\" IS NULL"));
        m.Entity<TemplateExercise>().HasIndex(x => new { x.UserId, x.TemplateId, x.Position });
        m.Entity<TemplateExercise>().HasIndex(x => new { x.UserId, x.TemplateId, x.SlotKey }).IsUnique();
        m.Entity<WorkoutTemplate>().HasIndex(x => new { x.UserId, x.ProgramId, x.ProgramPhaseId });
        m.Entity<SessionExercise>().HasIndex(x => new { x.UserId, x.SessionId, x.Position });
        m.Entity<SessionExercise>().HasIndex(x => new { x.UserId, x.SessionId, x.SourceSlotKey });
        // Per-exercise history (insights, previous exposures, clears) reads across every session.
        m.Entity<SessionExercise>().HasIndex(x => new { x.UserId, x.ExerciseId });
        m.Entity<ExerciseSubstitution>().HasIndex(x => new { x.UserId, x.SessionId, x.PendingRetention });
        m.Entity<CompletedSet>().HasIndex(x => new { x.UserId, x.SessionExerciseId, x.Position });
        m.Entity<WorkoutSession>().HasIndex(x => new { x.UserId, x.FinishedAt });
        // History lists and pages finished workouts by the day they started, as it dates them.
        m.Entity<WorkoutSession>().HasIndex(x => new { x.UserId, x.StartedAt });
        // Gym-scoped machine progression and gym deletion read a user's workouts by gym.
        m.Entity<WorkoutSession>().HasIndex(x => new { x.UserId, x.GymProfileId, x.FinishedAt });
        // One running estimate per exercise. Guid.Empty plus a name key is a real identity here,
        // not a null, so the database can hold the uniqueness instead of hoping the code does.
        m.Entity<ExerciseProgress>().HasIndex(x => new { x.UserId, x.ExerciseId, x.NameKey }).IsUnique().HasDatabaseName("IX_Progress_ExercisePerUser");
        m.Entity<ExerciseProgress>().Property(x => x.NameKey).HasMaxLength(160);
        m.Entity<ExerciseProgress>().ToTable("Progress", t =>
            t.HasCheckConstraint("CK_Progress_E1rm", "\"TrendE1rmKg\" >= 0 AND \"LastE1rmKg\" >= 0"));
        m.Entity<AiImport>().HasIndex(x => x.Created);
        m.Entity<AiImport>().ToTable("Imports", t =>
        {
            t.HasCheckConstraint("CK_Imports_Status", "\"Status\" IN ('pending','ready','accepted','discarded')");
            t.HasCheckConstraint("CK_Imports_Stage", "\"Stage\" IN ('select','done')");
        });
        m.Entity<CompletedSet>().ToTable("Sets", t =>
        {
            t.HasCheckConstraint("CK_Sets_Weight", "\"WeightKg\" IS NULL OR (\"WeightKg\" >= 0 AND \"WeightKg\" <= 1000)");
            t.HasCheckConstraint("CK_Sets_Reps", "\"Reps\" IS NULL OR (\"Reps\" > 0 AND \"Reps\" <= 1000)");
            // RPE is 1-10 in half-point steps; doubling must land on a whole number.
            t.HasCheckConstraint("CK_Sets_Rpe", "\"Rpe\" IS NULL OR (\"Rpe\" >= 1 AND \"Rpe\" <= 10 AND \"Rpe\" * 2 = FLOOR(\"Rpe\" * 2))");
            // RPE may be intentionally missing; that exposure repeats without advancing.
            t.HasCheckConstraint("CK_Sets_Duration", "\"DurationSeconds\" IS NULL OR (\"DurationSeconds\" > 0 AND \"DurationSeconds\" <= 7200)");
            // A completed timed set records seconds instead of reps.
            t.HasCheckConstraint("CK_Sets_Done", "NOT \"Done\" OR \"Reps\" IS NOT NULL OR \"DurationSeconds\" IS NOT NULL");
            t.HasCheckConstraint("CK_Sets_ResistanceMode", "\"ResistanceMode\" IN ('external','bodyweight','added','assistance','reps_only')");
            t.HasCheckConstraint("CK_Sets_SystemLoad", "\"SystemLoadKg\" IS NULL OR (\"SystemLoadKg\" >= 0 AND \"SystemLoadKg\" <= 1000)");
        });

        m.Entity<AiUsage>().HasKey(x => new { x.UserId, x.Date });
        m.Entity<AiUsage>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<AiUsage>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        m.Entity<MutationReceipt>().HasKey(x => new { x.UserId, x.Id });
        m.Entity<MutationReceipt>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<MutationReceipt>().HasIndex(x => x.Created);
        m.Entity<MutationReceipt>().Property(x => x.Operation).HasMaxLength(64);
        m.Entity<MutationReceipt>().Property(x => x.RequestHash).HasMaxLength(64);
        m.Entity<MutationReceipt>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

        Configure<GoogleHealthWorkoutSyncWork>(m);
        m.Entity<GoogleHealthWorkoutSyncWork>().HasIndex(x => new { x.UserId, x.WorkoutSessionId }).IsUnique();
        m.Entity<GoogleHealthWorkoutSyncWork>().HasIndex(x => new { x.ProcessingState, x.NextAttemptAt });

        m.Entity<GoogleHealthConnection>().HasKey(x => x.UserId);
        m.Entity<GoogleHealthConnection>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<GoogleHealthConnection>().HasIndex(x => x.GoogleIdHash).IsUnique();
        m.Entity<GoogleHealthConnection>().Property(x => x.Revision).IsConcurrencyToken();
        m.Entity<GoogleHealthConnection>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

        m.Entity<GoogleHealthOAuthState>().HasKey(x => x.State);
        m.Entity<GoogleHealthOAuthState>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<GoogleHealthOAuthState>().HasIndex(x => x.ExpiresAt);
        m.Entity<GoogleHealthOAuthState>().Property(x => x.HandoffVerifierHash).HasMaxLength(64);
        m.Entity<GoogleHealthOAuthState>().Property(x => x.PendingError).HasMaxLength(64);
        m.Entity<GoogleHealthOAuthState>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

        Configure<WorkoutPushDevice>(m);
        m.Entity<WorkoutPushDevice>().Property(x => x.DeviceId).HasMaxLength(200);
        m.Entity<WorkoutPushDevice>().Property(x => x.FcmToken).HasMaxLength(4096);
        m.Entity<WorkoutPushDevice>().HasIndex(x => new { x.UserId, x.DeviceId }).IsUnique();
        Configure<WorkoutRestAlertSchedule>(m);
        m.Entity<WorkoutRestAlertSchedule>().Property(x => x.DeviceId).HasMaxLength(200);
        // Store the full projects/.../tasks/... Cloud Tasks resource name for reliable cancellation.
        m.Entity<WorkoutRestAlertSchedule>().Property(x => x.TaskName).HasMaxLength(512);
        m.Entity<WorkoutRestAlertSchedule>().Property(x => x.Status).HasMaxLength(24);
        m.Entity<WorkoutRestAlertSchedule>().HasIndex(x => new { x.UserId, x.SessionId, x.DeviceId, x.Generation }).IsUnique();
        m.Entity<WorkoutRestAlertSchedule>().HasIndex(x => new { x.Status, x.ExpiresAt });
        m.Entity<WorkoutRestAlertSchedule>().HasIndex(x => new { x.Status, x.CreatedAt });
        // Cloud Tasks callbacks carry only the schedule id; the key leads with the account.
        m.Entity<WorkoutRestAlertSchedule>().HasIndex(x => x.Id);
        m.Entity<WorkoutRestAlertSchedule>().HasOne<WorkoutSession>().WithMany()
            .HasForeignKey(x => new { x.UserId, x.SessionId }).OnDelete(DeleteBehavior.Cascade);
        m.Entity<WorkoutRestAlertSchedule>().ToTable("WorkoutRestAlertSchedules", t =>
            t.HasCheckConstraint("CK_WorkoutRestAlertSchedules_Status", "\"Status\" IN ('pending','scheduled','dispatching','accepted','cancelled','disabled','expired','failed')"));

        m.Entity<AiConversation>().HasKey(x => x.Id);
        m.Entity<AiConversation>().Property(x => x.Version).IsConcurrencyToken();
        m.Entity<AiConversation>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<AiConversation>().HasIndex(x => x.UserId).IsUnique();
        m.Entity<AiConversation>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);

        m.Entity<AiConversationTurn>().HasKey(x => x.Id);
        m.Entity<AiConversationTurn>().HasIndex(x => x.CreatedAt);
        m.Entity<AiUsage>().HasIndex(x => x.Date);
        m.Entity<AiConversationTurn>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<AiConversationTurn>().HasIndex(x => new { x.ConversationId, x.ClientTurnId }).IsUnique();
        m.Entity<AiConversationTurn>().HasIndex(x => new { x.ConversationId, x.CreatedAt });
        m.Entity<AiConversationTurn>().HasOne(x => x.Conversation).WithMany(x => x.Turns).HasForeignKey(x => x.ConversationId).OnDelete(DeleteBehavior.Cascade);
        m.Entity<AiConversationTurn>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
    }

    /// Portable check that a rule sets at most one of its increment and weight list.
    private static string OneRule()
        => "\"LoadStepKg\" IS NULL OR \"AvailableLoadsJson\" IS NULL";

    private static string StepUnit() => "\"LoadStepUnit\" IN ('kg','lb')";

    /// Summaries leave with their workout (and so with the account); a pending marker outlives a
    /// deleted workout only until the next read clears it, so it hangs off the account alone.
    private void ConfigureExerciseSummaries(ModelBuilder m)
    {
        var summary = m.Entity<ExerciseSessionSummary>();
        summary.HasKey(x => new { x.UserId, x.ExerciseId, x.SessionId });
        summary.HasQueryFilter(x => x.UserId == CurrentUser);
        summary.HasOne<WorkoutSession>().WithMany().HasForeignKey(x => new { x.UserId, x.SessionId }).OnDelete(DeleteBehavior.Cascade);
        summary.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        summary.HasIndex(x => new { x.UserId, x.ExerciseId, x.FinishedAt });
        summary.HasIndex(x => new { x.UserId, x.SessionId });
        summary.Property(x => x.RowRir).HasMaxLength(4);
        summary.Property(x => x.LoadModel).HasMaxLength(32).HasDefaultValue(LoadModels.External);
        var repBest = m.Entity<ExerciseSessionRepBest>();
        repBest.HasKey(x => new { x.UserId, x.ExerciseId, x.Target, x.SessionId });
        repBest.HasQueryFilter(x => x.UserId == CurrentUser);
        repBest.HasOne<WorkoutSession>().WithMany().HasForeignKey(x => new { x.UserId, x.SessionId }).OnDelete(DeleteBehavior.Cascade);
        repBest.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        repBest.HasIndex(x => new { x.UserId, x.SessionId });
        repBest.Property(x => x.Rir).HasMaxLength(4);
        var pending = m.Entity<ExerciseSummaryPending>();
        pending.ToTable("ExerciseSummaryPending");
        pending.HasKey(x => new { x.UserId, x.SessionId });
        pending.HasQueryFilter(x => x.UserId == CurrentUser);
        pending.HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
    }

    private void Configure<T>(ModelBuilder m) where T : OwnedRecord
    {
        m.Entity<T>().HasBaseType((Type?)null);
        m.Entity<T>().HasKey(x => new { x.UserId, x.Id });
        m.Entity<T>().HasQueryFilter(x => x.UserId == CurrentUser);
        m.Entity<T>().Property(x => x.Revision).IsConcurrencyToken();
        m.Entity<T>().HasOne<AppUser>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
    }

    public override async Task<int> SaveChangesAsync(bool acceptAllChangesOnSuccess, CancellationToken cancellationToken = default)
    {
        foreach (var entry in ChangeTracker.Entries<PersonalApiToken>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (CurrentUser != entry.Entity.UserId || entry.Property(x => x.UserId).IsModified)
                throw new InvalidOperationException("Personal API token ownership violation.");
        foreach (var entry in ChangeTracker.Entries<OwnedRecord>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
        {
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser))
                throw new InvalidOperationException("Record ownership violation.");
            if (entry.State != EntityState.Added && entry.Property(x => x.UserId).IsModified)
                throw new InvalidOperationException("Record ownership cannot change.");
        }
        foreach (var entry in ChangeTracker.Entries<MutationReceipt>().Where(e => e.State is EntityState.Added or EntityState.Modified))
            if (entry.Entity.UserId != CurrentUser) throw new InvalidOperationException("Receipt ownership violation.");
        foreach (var entry in ChangeTracker.Entries<AiUsage>().Where(e => e.State is EntityState.Added or EntityState.Modified))
            if (!MaintenanceAccess && entry.Entity.UserId != CurrentUser) throw new InvalidOperationException("Usage ownership violation.");
        foreach (var entry in ChangeTracker.Entries<AiConversation>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser)) throw new InvalidOperationException("Conversation ownership violation.");
        foreach (var entry in ChangeTracker.Entries<AiConversationTurn>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser)) throw new InvalidOperationException("Turn ownership violation.");
        foreach (var entry in ChangeTracker.Entries<GoogleHealthConnection>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser)) throw new InvalidOperationException("Connection ownership violation.");
        foreach (var entry in ChangeTracker.Entries<GoogleHealthOAuthState>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser)) throw new InvalidOperationException("OAuth state ownership violation.");
        // Only the seed command may write the shared catalog.
        foreach (var entry in ChangeTracker.Entries<Exercise>().Where(e => e.State != EntityState.Unchanged))
            if (!MaintenanceAccess) throw new InvalidOperationException("The exercise catalog is read-only.");
        foreach (var entry in ChangeTracker.Entries<ExerciseAlias>().Where(e => e.State != EntityState.Unchanged))
            if (!MaintenanceAccess) throw new InvalidOperationException("The exercise catalog is read-only.");
        foreach (var entry in ChangeTracker.Entries<TrainingReadModel>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser))
                throw new InvalidOperationException("Read model ownership violation.");
        foreach (var entry in ChangeTracker.Entries<ResourceGeneration>().Where(e => e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
            if (!MaintenanceAccess && (CurrentUser == null || entry.Entity.UserId != CurrentUser))
                throw new InvalidOperationException("Generation ownership violation.");
        foreach (var entry in ChangeTracker.Entries().Where(e => (e.Entity is ExerciseSessionSummary or ExerciseSessionRepBest or ExerciseSummaryPending)
            && e.State is EntityState.Added or EntityState.Modified or EntityState.Deleted))
        {
            var owner = entry.Entity switch
            {
                ExerciseSessionSummary summary => summary.UserId,
                ExerciseSessionRepBest best => best.UserId,
                _ => ((ExerciseSummaryPending)entry.Entity).UserId
            };
            if (!MaintenanceAccess && (CurrentUser == null || owner != CurrentUser))
                throw new InvalidOperationException("Exercise summary ownership violation.");
        }
        var generations = await ResourceGenerationWriter.Changes(this, cancellationToken);
        var summariesPending = await ExerciseSummaryPendingWriter.Affected(this, cancellationToken);
        await using var transaction = (generations.Count > 0 || summariesPending.Count > 0) && Database.CurrentTransaction == null
            ? await Database.BeginTransactionAsync(cancellationToken) : null;
        // Changes are accepted only once the generation bump has been written and our own
        // transaction committed: if either fails the rows roll back, and the tracked edits must
        // stay pending so a retry on this context writes them again.
        var saved = await base.SaveChangesAsync(acceptAllChangesOnSuccess: false, cancellationToken);
        foreach (var generation in generations) await ResourceGenerationWriter.Write(this, generation, cancellationToken);
        await ExerciseSummaryPendingWriter.Write(this, summariesPending, cancellationToken);
        if (transaction != null) await transaction.CommitAsync(cancellationToken);
        if (acceptAllChangesOnSuccess) ChangeTracker.AcceptAllChanges();
        return saved;
    }
}
