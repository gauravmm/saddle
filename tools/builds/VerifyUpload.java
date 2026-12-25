import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.jar.JarFile;

// Reading to EOF invokes JDK signature verification. A valid signature on one
// entry must never authorize unsigned content added to the rest of the AAB.
class VerifyUpload {
    public static void main(String[] args) throws Exception {
        var seen = new HashSet<String>();
        var digest = MessageDigest.getInstance("SHA-256");
        try (var bundle = new JarFile(args[0], true)) {
            var entries = bundle.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String path = entry.getName();
                if (!seen.add(path)) throw new SecurityException("Duplicate " + path);
                if (entry.isDirectory() || path.matches("META-INF/(MANIFEST[.]MF|UPLOAD\\.(SF|RSA))")) continue;
                try (var stream = bundle.getInputStream(entry)) {
                    stream.transferTo(OutputStream.nullOutputStream());
                }
                var signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1)
                    throw new SecurityException("Missing or ambiguous signer on " + path);
                var cert = signers[0].getSignerCertPath().getCertificates().get(0);
                if (!HexFormat.of().formatHex(digest.digest(cert.getEncoded())).equals(args[1]))
                    throw new SecurityException("Unexpected signer on " + path);
                ((java.security.cert.X509Certificate)cert).checkValidity();
            }
        }
        if (!seen.contains("base/manifest/AndroidManifest.xml")) throw new SecurityException("Missing manifest");
        System.out.println("Checked upload signature and certificate across " + seen.size() + " entries.");
    }
}
