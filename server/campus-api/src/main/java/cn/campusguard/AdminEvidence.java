package cn.campusguard;

import java.io.IOException;
import java.nio.file.Files;
import org.springframework.http.*;

final class AdminEvidence {
    private AdminEvidence() {}

    // Callers first check the module permission and the exact parent record.
    static ResponseEntity<byte[]> read(Photos photos,long actor,long fileId) throws IOException {
        byte[] image=Files.readAllBytes(photos.readable(actor,fileId));
        if(image.length<2)throw photos.missing();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .contentType(image[0]==(byte)0x89?MediaType.IMAGE_PNG:MediaType.IMAGE_JPEG).body(image);
    }
}
