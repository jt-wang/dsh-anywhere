package dev.dshmobile.nsh;
import org.junit.Test;
import static org.junit.Assert.*;
import java.nio.charset.StandardCharsets;

public class PresentedTest {
    @Test public void onlyOneBoundedNameInExportDirectory() {
        assertEquals("春.png", Presented.name("../outside\\春.png"));
        assertEquals("file", Presented.name("/.."));
        assertTrue(Presented.name("春".repeat(181)).getBytes(StandardCharsets.UTF_8).length <= 180);
    }
}
