package com.luoboduner.moo.tool.util;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;
import java.util.Iterator;

/** Inspect image dimensions before allocation; decode a single local image frame. */
public final class BoundedImageReader {
    private static final long MAX_FILE_BYTES = 256L * 1024 * 1024;
    private static final long MAX_PIXELS = 48_000_000L;
    private BoundedImageReader() {}
    public static BufferedImage read(File file) throws IOException {
        if (file == null || !file.isFile() || file.length() > MAX_FILE_BYTES) throw new IOException("Image is unavailable or exceeds the local file size limit");
        try (ImageInputStream input = ImageIO.createImageInputStream(file)) {
            if (input == null) throw new IOException("Cannot open image");
            Iterator<ImageReader> readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw new IOException("Unsupported image format");
            ImageReader reader = readers.next();
            try {
                reader.setInput(input, true, true);
                int w=reader.getWidth(0), h=reader.getHeight(0);
                if (w<1 || h<1 || (long)w*h>MAX_PIXELS) throw new IOException("Image exceeds the 48 megapixel local processing limit");
                BufferedImage image=reader.read(0);
                if(image==null) throw new IOException("Unsupported or invalid image");
                return image;
            } finally { reader.dispose(); }
        }
    }
}
