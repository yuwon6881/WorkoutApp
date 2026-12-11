# Keep generic type signatures and annotations needed by Gson deserialization.
-keepattributes Signature, *Annotation*, EnclosingMethod, InnerClasses

# Keep all Wear OS API and SQLite JSON data models (fields and constructors) for Gson.
-keep class com.workoutapp.wear.data.** { *; }

# Keep Gson TypeToken subclasses used for generic maps (e.g. setTimers).
-keep class * extends com.google.gson.reflect.TypeToken
-keep public class * implements java.lang.reflect.Type

# Keep Android components instantiated by the OS or WorkManager.
-keep public class com.workoutapp.wear.MainActivity
-keep public class com.workoutapp.wear.service.WorkoutOngoingService
-keep public class com.workoutapp.wear.worker.WorkoutSyncWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
