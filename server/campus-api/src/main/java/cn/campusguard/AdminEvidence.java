package cn.campusguard;

import java.io.IOException;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import org.springframework.http.*;

final class AdminEvidence {
    private AdminEvidence() {}

    // Spring evaluates If-None-Match only after permission, association and file checks.
    static ResponseEntity<byte[]> orderPhoto(Photos photos,long actor,long fileId) throws IOException {
        var photo=read(photos,actor,fileId);
        try {
            byte[] digest=MessageDigest.getInstance("SHA-256").digest(photo.getBody());
            return ResponseEntity.ok().headers(photo.getHeaders())
                .eTag(HexFormat.of().formatHex(digest)).body(photo.getBody());
        } catch(NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    // Callers first check the module permission and the exact parent record.
    static ResponseEntity<byte[]> read(Photos photos,long actor,long fileId) throws IOException {
        byte[] image=Files.readAllBytes(photos.readable(actor,fileId));
        if(image.length<2)throw photos.missing();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .contentType(image[0]==(byte)0x89?MediaType.IMAGE_PNG:MediaType.IMAGE_JPEG).body(image);
    }
}
