import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

class MooToolRegex {
    private static final int MAX_MATCHES = 5_000;
    private static final int MAX_ENCODED_SIZE = 1_500_000;

    private static String decode(String value) {
        return new String(Base64.getDecoder().decode(value), StandardCharsets.UTF_8);
    }

    private static String encode(String value) {
        return value == null ? "" : Base64.getEncoder().encodeToString(value.getBytes(StandardCharsets.UTF_8));
    }

    public static void main(String[] args) {
        try (BufferedReader input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
            String pattern = decode(input.readLine());
            String source = decode(input.readLine());
            int flags = Integer.parseInt(input.readLine());
            boolean global = Boolean.parseBoolean(input.readLine());
            Matcher matcher = Pattern.compile(pattern, flags).matcher(source);
            int count = 0;
            int size = 0;
            while (matcher.find()) {
                if (++count > MAX_MATCHES) {
                    System.out.println("LIMIT");
                    return;
                }
                StringBuilder row = new StringBuilder("M\t").append(matcher.start());
                for (int i = 0; i <= matcher.groupCount(); i++) {
                    row.append('\t').append(encode(matcher.group(i)));
                    if (size + row.length() > MAX_ENCODED_SIZE) {
                        System.out.println("LIMIT");
                        return;
                    }
                }
                size += row.length();
                System.out.println(row);
                if (!global) break;
            }
        } catch (Exception error) {
            System.out.println("ERROR\t" + encode(error.getMessage()));
        }
    }
}
