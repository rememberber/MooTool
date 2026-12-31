import kotlin.test.*
class FormattingTest {
 @Test fun formatsAndPreservesData() { assertEquals("{\n    \"a\": 1\n}",formattedJson("{\"a\":1}").getOrThrow()); assertEquals("{\"a\":1}",formattedJson("{\n \"a\":1\n}",true).getOrThrow()) }
 @Test fun rejectsInvalid() { assertTrue(formattedJson("{oops").isFailure) }
}
