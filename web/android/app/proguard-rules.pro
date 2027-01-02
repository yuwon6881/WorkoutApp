# Capacitor finds its plugins by class name and calls their methods by reflection. Its own rules, which come
# with the library, keep every public class that extends Plugin, WorkoutPlugin included.

# Crash reports keep the real lines; the names are read back with the build's mapping file.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
