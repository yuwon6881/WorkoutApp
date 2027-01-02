using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.EntityFrameworkCore;
using Workout.Api.Data;
using Workout.Api.Domain;
using Workout.Api.Endpoints;
using Workout.Api.Services;
using OpenIddict.Validation.AspNetCore;
using Workout.Api.Services.RestAlerts;
using Workout.Api.Services.AI;
using Workout.Api.Services.AI.Agent;
using Workout.Api.Services.AI.Tools;

var builder=WebApplication.CreateBuilder(args);
if(int.TryParse(Environment.GetEnvironmentVariable("PORT"),out var cloudRunPort))builder.WebHost.UseUrls($"http://0.0.0.0:{cloudRunPort}");
builder.Configuration.AddJsonFile("appsettings.Local.json",optional:true,reloadOnChange:false);
if(!builder.Environment.IsDevelopment()&&(!Uri.TryCreate(builder.Configuration["PublicOrigin"],UriKind.Absolute,out var publicOrigin)||publicOrigin.Scheme!="https"))
    throw new InvalidOperationException("PublicOrigin must be the exact public HTTPS origin in production.");
// Cloud Run's front end appends the caller's address to X-Forwarded-For from proxy addresses that
// are not loopback, so the known lists are cleared. Only that last hop is read: the watch calls
// Cloud Run directly, and any earlier entry could have been written by the client.
builder.Services.Configure<ForwardedHeadersOptions>(o=>
{
    o.ForwardedHeaders=ForwardedHeaders.XForwardedFor|ForwardedHeaders.XForwardedProto;
    o.ForwardLimit=1;
    o.KnownIPNetworks.Clear();
    o.KnownProxies.Clear();
});
builder.Services.AddResponseCompression(o=>
{
    o.EnableForHttps=true;
    o.MimeTypes=["application/json","text/plain","text/css","application/javascript"];
});
builder.Services.AddSingleton<DatabaseMetricsInterceptor>();
builder.Services.AddSingleton<DatabaseConnectionMetricsInterceptor>();
builder.Services.AddMemoryCache(o => o.SizeLimit = 256);
builder.Services.AddSingleton<DatabaseWarmup>();
builder.Services.AddSingleton<IMaintenanceTokenVerifier, GoogleMaintenanceTokenVerifier>();
builder.Services.AddSingleton<MaintenanceGate>();
builder.Services.AddTransient<ExternalCallMetricsHandler>();
builder.Services.AddDbContext<AppDb>((services,o)=>
{
    o.AddInterceptors(services.GetRequiredService<DatabaseMetricsInterceptor>());
    o.AddInterceptors(services.GetRequiredService<DatabaseConnectionMetricsInterceptor>());
    var connection=builder.Configuration.GetConnectionString("Database");
    if(!string.IsNullOrWhiteSpace(connection)) o.UseNpgsql(ConnectionSettings.Normalize(connection));
    else if(builder.Environment.IsDevelopment()) o.UseSqlite("Data Source="+(builder.Configuration["Database:SqlitePath"]??"workout.db"));
    else throw new InvalidOperationException("ConnectionStrings:Database must be configured in production.");
});
builder.Services.AddScoped<AuthService>();
builder.Services.AddScoped<CatalogService>();
builder.Services.AddScoped<ExerciseService>();
builder.Services.AddScoped<ExerciseLoadSettingsService>();
builder.Services.AddScoped<LoadSettingsService>();
builder.Services.AddScoped<GymProfileService>();
builder.Services.AddScoped<TemplateService>();
builder.Services.AddScoped<ProgramProgressService>();
builder.Services.AddScoped<ProgramLifecycleService>();
builder.Services.AddScoped<ProgramService>();
builder.Services.AddScoped<ActiveSlotService>();
builder.Services.AddScoped<ProgramEditorService>();
builder.Services.AddScoped<ProgressionService>();
builder.Services.AddScoped<MuscleBalanceService>();
builder.Services.AddScoped<PersonalNextWorkoutService>();
builder.Services.AddScoped<PersonalTrendsService>();
builder.Services.AddScoped<GoogleHealthWorkoutSummaryService>();
builder.Services.AddScoped<NutritionContextService>();
builder.Services.AddSingleton<SharedAccessTokenService>();
builder.Services.AddSingleton<IAccountDeletionNoticeValidator>(sp => sp.GetRequiredService<SharedAccessTokenService>());
builder.Services.AddScoped<AccountErasureService>();
builder.Services.AddScoped<OpenIddictAccessTokenService>();
builder.Services.AddScoped<ISharedAccessTokenValidator>(services => services.GetRequiredService<OpenIddictAccessTokenService>());
builder.Services.AddScoped<FitnessConnectionClient>();
builder.Services.AddHttpClient<IIntegrationKms, IntegrationKmsService>(c => c.Timeout = TimeSpan.FromSeconds(30)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddHttpClient<GoogleHealthService>(c => c.Timeout = TimeSpan.FromSeconds(30)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddHttpClient<GoogleHealthWorkoutSyncService>(c => c.Timeout = TimeSpan.FromSeconds(30)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddScoped<IntegrationTokenService>();
builder.Services.AddScoped<WorkoutService>();
builder.Services.AddScoped<WatchLiveWorkoutService>();
builder.Services.AddScoped<WatchPairingService>();
builder.Services.AddSingleton<IGoogleAccessTokenProvider, GoogleAdcAccessTokenProvider>();
builder.Services.AddHttpClient<IWorkoutPushSender, WorkoutFcmPushSender>(c => c.Timeout = TimeSpan.FromSeconds(15));
builder.Services.AddHttpClient<IWorkoutRestTaskQueue, CloudTasksRestAlertQueue>(c => c.Timeout = TimeSpan.FromSeconds(10));
builder.Services.AddSingleton<ICloudTaskTokenValidator, GoogleCloudTaskTokenValidator>();
builder.Services.AddScoped<WorkoutRestAlertService>();
builder.Services.AddScoped<ProgramDocumentService>();
builder.Services.AddScoped<RetentionService>();
builder.Services.AddHostedService<RetentionWorker>();
builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = OpenIddictValidationAspNetCoreDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = OpenIddictValidationAspNetCoreDefaults.AuthenticationScheme;
});
builder.Services.AddOpenIddict().AddValidation(options =>
{
    options.SetIssuer(new Uri(builder.Configuration["Identity:Issuer"] ?? "http://fitness-account"));
    options.AddAudiences(
        builder.Configuration["Identity:WorkoutAudience"] ?? "workout-api",
        builder.Configuration["Identity:NutritionAudience"] ?? "nutrition-api");
    options.UseSystemNetHttp();
    options.UseAspNetCore();
});
builder.Services.AddHttpClient<AiChatClient>(c=>c.Timeout=TimeSpan.FromSeconds(45)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddScoped<IAiTool, GetWorkoutHistoryTool>();
builder.Services.AddScoped<IAiTool, GetWorkoutDetailTool>();
builder.Services.AddScoped<IAiTool, GetExerciseProgressTool>();
builder.Services.AddScoped<IAiTool, GetExerciseCatalogTool>();
builder.Services.AddScoped<IAiTool, GetProgramOverviewTool>();
builder.Services.AddScoped<IAiTool, GetMuscleBalanceTool>();
builder.Services.AddScoped<IAiTool, GetActiveWorkoutTool>();
builder.Services.AddScoped<IAiTool, GetNextWorkoutTool>();
builder.Services.AddScoped<IAiTool, GetTrainingTrendsTool>();
builder.Services.AddScoped<NutritionSummaryService>();
builder.Services.AddScoped<IAiTool, GetNutritionSummaryTool>();
builder.Services.AddScoped<AiToolRegistry>();
builder.Services.AddScoped<AiToolExecutor>();
builder.Services.AddScoped<PersonalApiToolGateway>();
builder.Services.AddScoped<AiBaselineSnapshotBuilder>();
builder.Services.AddScoped<AiAgentEngine>();
builder.Services.AddScoped<AiChatUsageMeter>();
builder.Services.AddScoped<AiAgentServices>();
builder.Services.AddScoped<AiConversationMemoryService>();
builder.Services.AddScoped<AiAssistantService>();
builder.Services.AddHttpClient("nutrition", c => c.Timeout = TimeSpan.FromSeconds(10)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddHttpClient("fitness-account", c => c.Timeout = TimeSpan.FromSeconds(10)).AddHttpMessageHandler<ExternalCallMetricsHandler>();
builder.Services.AddSingleton<CentralIdentityReadiness>();
builder.Services.Configure<Microsoft.AspNetCore.Routing.RouteHandlerOptions>(options => options.ThrowOnBadRequest = true);
builder.Services.AddRateLimiter(o=>
{
    static RateLimitPartition<string> AccountWindow(HttpContext http,int permits)=>RateLimitPartition.GetFixedWindowLimiter(
        http.RequestServices.GetRequiredService<AppDb>().CurrentUser?.ToString() ?? "unauthenticated",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=permits,Window=TimeSpan.FromMinutes(5),QueueLimit=0 });
    o.RejectionStatusCode=429;
    // Without this a rejected request is an empty 429 and the app can only say "something went
    // wrong", which reads like a bug rather than a limit the user can simply wait out.
    o.OnRejected=async(context,token)=>
    {
        context.HttpContext.Response.StatusCode=429;
        context.HttpContext.Response.Headers.CacheControl="no-store";
        var message = "Too many requests. Wait a few minutes and try again.";
        if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
        {
            var seconds = Math.Max(1, (int)Math.Ceiling(retryAfter.TotalSeconds));
            context.HttpContext.Response.Headers.RetryAfter = seconds.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var minutes = (int)Math.Ceiling(seconds / 60d);
            var wait = seconds < 60 ? $"{seconds} {(seconds == 1 ? "second" : "seconds")}"
                : $"{minutes} {(minutes == 1 ? "minute" : "minutes")}";
            message = $"Too many requests. Try again in {wait}.";
        }
        await context.HttpContext.Response.WriteAsJsonAsync(new { message }, token);
    };
    o.AddPolicy("central-sign-in",http=>RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=120,Window=TimeSpan.FromMinutes(1),QueueLimit=0 }));
    o.AddPolicy("ai-chat",http=>RateLimitPartition.GetFixedWindowLimiter(
        http.RequestServices.GetRequiredService<AppDb>().CurrentUser?.ToString() ?? "unauthenticated",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=20,Window=TimeSpan.FromMinutes(1),QueueLimit=0 }));
    o.AddPolicy(PersonalApiProgramEndpoints.CreateLimit,http=>AccountWindow(http,10));
    o.AddPolicy(PersonalApiProgramEndpoints.CheckLimit,http=>AccountWindow(http,30));
    o.AddPolicy("watch-pair-start",http=>RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=5,Window=TimeSpan.FromMinutes(15),QueueLimit=0 }));
    o.AddPolicy("watch-pair-status",http=>RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=40,Window=TimeSpan.FromMinutes(2),QueueLimit=0 }));
    // Approval comes from the signed-in phone through the Vercel proxy, whose shared egress address
    // would pool every account; the signed-in account is the caller.
    o.AddPolicy("watch-pair-approve",http=>RateLimitPartition.GetFixedWindowLimiter(
        http.RequestServices.GetRequiredService<AppDb>().CurrentUser?.ToString() ?? "unauthenticated",
        _=>new FixedWindowRateLimiterOptions { PermitLimit=10,Window=TimeSpan.FromMinutes(5),QueueLimit=0 }));
});
builder.Services.AddSingleton<PersonalApiAccessLimits>();
var app=builder.Build();
var requestMeter=new Meter("Fitness.Workout.Api","1.0");
var requestCount=requestMeter.CreateCounter<long>("http.server.request.count");
var requestDuration=requestMeter.CreateHistogram<double>("http.server.request.duration", "ms");
var responseBytes=requestMeter.CreateHistogram<long>("http.server.response.bytes", "bytes");
app.UseForwardedHeaders();
app.UseServerTimeHeader();
app.UseAuthentication();
app.UseResponseCompression();
app.Use(async(http,next)=>
{
    var started=Stopwatch.GetTimestamp();
    try { await next(); }
    finally
    {
        var route=http.GetEndpoint()?.DisplayName ?? "unmatched";
        requestCount.Add(1, new KeyValuePair<string,object?>("route",route), new KeyValuePair<string,object?>("method",http.Request.Method), new KeyValuePair<string,object?>("status",http.Response.StatusCode));
        requestDuration.Record(Stopwatch.GetElapsedTime(started).TotalMilliseconds, new KeyValuePair<string,object?>("route",route), new KeyValuePair<string,object?>("method",http.Request.Method));
        if(http.Response.ContentLength is { } length) responseBytes.Record(length, new KeyValuePair<string,object?>("route",route));
    }
});
app.Use(async(http,next)=>
{
    http.Response.Headers.XContentTypeOptions="nosniff";
    if(!app.Environment.IsDevelopment()) http.Response.Headers.StrictTransportSecurity="max-age=31536000";
    http.Response.Headers["Referrer-Policy"]="same-origin";
    http.Response.Headers.ContentSecurityPolicy="default-src 'self'; img-src 'self' blob: data:; style-src 'self'; style-src-elem 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; worker-src 'self'; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    if(http.Request.Path.StartsWithSegments("/api")) http.Response.Headers.CacheControl="no-store";
    IAsyncDisposable? readGate=null;
    try
    {
        var isApi = http.Request.Path.StartsWithSegments("/api");
        var isWatchPairingBootstrap = isApi && WatchAuthentication.IsPairingBootstrap(http.Request);
        var isWatchAuthenticated = false;
        // The account-deletion receiver is server-to-server and authenticated by its signed notice.
        var isAccountDeletionNotice = http.Request.Path.Value == AccountDeletionEndpoints.Path;
        var isUnprotectedApiPath = isAccountDeletionNotice || http.Request.Path.Value is "/api/auth/central/start" or "/api/auth/central/callback" or "/api/integrations/google-health/callback";
        if (HttpMethods.IsGet(http.Request.Method) && http.Request.Path == "/api/personal-api/openapi.json")
        {
            await next();
            return;
        }
        if (isApi && PersonalApiTokenEndpoints.HasPersonalBearer(http.Request))
            await PersonalApiTokenEndpoints.AuthenticatePersonalToken(http, http.RequestServices.GetRequiredService<AppDb>());
        else if(isApi && !http.Request.Path.StartsWithSegments("/api/integrations/v1") && !isUnprotectedApiPath && !isWatchPairingBootstrap)
        {
            var db=http.RequestServices.GetRequiredService<AppDb>();
            var deviceToken=http.Request.Headers[WatchAuthentication.DeviceTokenHeader].ToString();
            if(!string.IsNullOrWhiteSpace(deviceToken))
            {
                Validation.Require(WatchAuthentication.CanUseDeviceSession(http.Request),"This watch session cannot access that resource.",403);
                var watchUser=await WatchAuthentication.FindAccountForDeviceToken(db,deviceToken,http.RequestAborted);
                Validation.Require(watchUser is not null,"This watch is no longer connected. Pair it with WorkoutApp again.",401);
                db.CurrentUser=watchUser!.Value;
                isWatchAuthenticated=true;
            }
            else
            {
                var token=http.Request.Cookies[AuthService.Cookie];
                Validation.Require(!string.IsNullOrEmpty(token),"Sign in to load your training.",401);
                var hash=AuthService.Hash(token!);
                var session=await db.Sessions.AsNoTracking().SingleOrDefaultAsync(s=>s.Hash==hash&&s.Expires>DateTime.UtcNow,http.RequestAborted);
                Validation.Require(session!=null,"Your session expired. Sign in again to continue.",401);db.CurrentUser=session!.UserId;
            }
        }
        if(!HttpMethods.IsGet(http.Request.Method)&&!HttpMethods.IsHead(http.Request.Method)&&isApi)
        {
            // A personal bearer is already confined to its marked routes; a bearer is not ambient, so it is not a CSRF vector.
            if(isWatchAuthenticated || isAccountDeletionNotice || PersonalApiTokenEndpoints.IsTokenRequest(http)) { /* Device tokens, signed deletion notices and personal bearers do not use browser origin checks. */ }
            else if(isWatchPairingBootstrap)
            {
                Validation.Require(string.IsNullOrEmpty(http.Request.Headers.Origin) &&
                    http.Request.Headers[WatchAuthentication.WearClientHeader]=="1",
                    "Watch pairing requests must come from the Wear OS app.",403);
            }
            else
            {
                var origin=http.Request.Headers.Origin.ToString();
                var allowed=builder.Configuration["PublicOrigin"]??$"{http.Request.Scheme}://{http.Request.Host}";
                Validation.Require(origin==allowed&&http.Request.Headers["X-Workout-Request"]=="1","Request origin is not allowed.",403);
            }
        }
        // A tool run and a program check are POSTs that only read, so they take the read gate and never see a half-applied mutation.
        // The version check takes the gate itself around each read, because it may then wait for a change.
        var waitsForChange=http.Request.Path.Value is TrainingEndpoints.ActiveVersionPath or WatchAuthentication.ActiveVersionPath;
        if((HttpMethods.IsGet(http.Request.Method)&&http.Request.Path.StartsWithSegments("/api")&&!waitsForChange)||PersonalApiTokenEndpoints.IsReadOnlyPost(http))
            readGate=await MutationLock.AcquireRead(http.RequestServices.GetRequiredService<AppDb>(),http.RequestAborted);
        await next();
    }
    catch(DomainException ex) { http.Response.StatusCode=ex.Status;await http.Response.WriteAsJsonAsync(new { message=ex.Message }); }
    catch(DbUpdateConcurrencyException) { http.Response.StatusCode=409;await http.Response.WriteAsJsonAsync(new { message="This workout changed on another device. Refresh to see the newer version before saving." }); }
    catch(DbUpdateException) { http.Response.StatusCode=409;await http.Response.WriteAsJsonAsync(new { message="This record conflicts with saved data. Refresh and review before retrying." }); }
    catch(BadHttpRequestException ex) when (!http.Response.HasStarted)
    {
        http.Response.StatusCode = ex.StatusCode;
        await http.Response.WriteAsJsonAsync(new { message = "The request was not valid." });
    }
    catch(System.Text.Json.JsonException) { http.Response.StatusCode=400;await http.Response.WriteAsJsonAsync(new { message="Invalid data format." }); }
    finally { if(readGate is not null) await readGate.DisposeAsync(); }
});
app.UseRateLimiter();
app.UseDefaultFiles();app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse=c=> { if(c.File.Name=="sw.js"||c.File.Name=="index.html") c.Context.Response.Headers.CacheControl="no-cache"; } });
app.MapGet(PersonalApiSpecification.Path, PersonalApiSpecification.Get);
app.MapPersonalApiTokens();
app.MapPersonalApiReads();
app.MapPersonalApiTools();
app.MapPersonalApiPrograms();
app.MapAuth();app.MapCentralAuth();app.MapBootstrap();app.MapPerformanceReads();app.MapCatalog();app.MapLoadSettings();app.MapGyms();app.MapTemplates();app.MapPrograms();app.MapProgramEditor();app.MapWorkouts();app.MapMaintenance();app.MapIntegrations();app.MapGoogleHealth();app.MapRestAlerts();app.MapWatch();app.MapAi();app.MapAccountDeletion();
// `?db=1` is the page's early warm-up call; the plain probe stays database-free.
app.MapGet("/health",async(HttpContext http,DatabaseWarmup warmup)=>
{
    if(http.Request.Query["db"]!="1")return Results.Json(new { status="ok" });
    var ready=await warmup.EnsureAwakeAsync(http.RequestServices.GetRequiredService<AppDb>(),http.RequestAborted);
    return Results.Json(new { status="ok",database=ready?"ready":"unavailable" });
});
app.MapFallback(async http=>
{
    if(http.Request.Path.StartsWithSegments("/api")||Path.HasExtension(http.Request.Path)) { http.Response.StatusCode=404;return; }
    var file=Path.Combine(app.Environment.WebRootPath??"wwwroot","index.html");
    if(!File.Exists(file)) { http.Response.StatusCode=404;return; }
    http.Response.ContentType="text/html";http.Response.Headers.CacheControl="no-cache";await http.Response.SendFileAsync(file);
});
await using(var scope=app.Services.CreateAsyncScope())
{
    var db=scope.ServiceProvider.GetRequiredService<AppDb>();
    // Built while the instance has its extra startup CPU, so the first request does not wait for it. No database is reached.
    _=db.Model;
    if(db.Database.IsSqlite()&&app.Environment.IsDevelopment())
    {
        await db.Database.EnsureCreatedAsync();
        await SqliteCompatibility.EnsureMissingTables(db, CancellationToken.None);
        await SqliteCompatibility.EnsureEffortCapability(db, CancellationToken.None);
    }
    else if(builder.Configuration.GetValue("Database:MigrateOnStartup",true)||args.Contains("--migrate-only")||args.Any(a=>a.StartsWith("--seed-exercises=",StringComparison.Ordinal)))
    {
        var rawConn=builder.Configuration.GetConnectionString("Database");
        if(!string.IsNullOrWhiteSpace(rawConn))
        {
            await using var migrateDb=new AppDb(new DbContextOptionsBuilder<AppDb>().UseNpgsql(ConnectionSettings.Direct(rawConn)).Options);
            await migrateDb.Database.MigrateAsync();
        }
        else await db.Database.MigrateAsync();
    }
    var seedArgument=args.FirstOrDefault(a=>a.StartsWith("--seed-exercises=",StringComparison.Ordinal));
    if(seedArgument!=null)
    {
        var report=await CatalogSeed.Run(db,seedArgument["--seed-exercises=".Length..],args.Contains("--deactivate-missing"),CancellationToken.None);
        Console.WriteLine(report);
        return;
    }
}
if(args.Contains("--migrate-only")) return;
if(args.Contains("--backfill-read-models"))
{
    await ReadModelMaintenance.Backfill(app.Services, CancellationToken.None);
    return;
}
app.Run();
public partial class Program;
