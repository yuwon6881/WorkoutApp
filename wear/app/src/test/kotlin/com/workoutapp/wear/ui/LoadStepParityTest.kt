package com.workoutapp.wear.ui

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The examples the web app's `loadStepper.test.ts` reads too, so a press lands on the same weight everywhere. */
class LoadStepParityTest {
    @Test
    fun a_press_lands_where_the_web_app_says() {
        val file = requireNotNull(javaClass.classLoader?.getResourceAsStream("load-steps.json")) { "load-steps.json is missing" }
        val cases = file.reader().use { JsonParser.parseReader(it).asJsonObject.getAsJsonArray("cases").map { case -> case.asJsonObject } }
        assertTrue("The examples were read", cases.size >= 20)
        cases.forEach { case ->
            val name = case["name"].asString
            val list = case["list"]?.asJsonArray?.map { it.asDouble }.orEmpty()
            val max = case.number("max") ?: Double.POSITIVE_INFINITY
            fun press(up: Boolean) = stepLoad(case.number("from"), case["step"].asDouble, up, list, max)
            assertEquals("$name, down", case.number("down"), press(false))
            assertEquals("$name, up", case.number("up"), press(true))
        }
    }

    private fun JsonObject.number(key: String): Double? = this[key]?.takeUnless { it.isJsonNull }?.asDouble
}
