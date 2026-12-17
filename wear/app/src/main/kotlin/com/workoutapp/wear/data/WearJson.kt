package com.workoutapp.wear.data

import com.google.gson.Gson
import com.google.gson.GsonBuilder

/** Shared Gson instance across the watch data layer to avoid repeated reflection/adapter allocation. */
internal val WearGson: Gson = GsonBuilder().serializeNulls().create()
