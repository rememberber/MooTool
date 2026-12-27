package com.luoboduner.moo.tool.service;

import lombok.Getter;
import lombok.Setter;
import lombok.ToString;

/**
 * <pre>
 * HttpSendResult
 * </pre>
 *
 * @author <a href="https://github.com/rememberber">Zhou Bo</a>
 * @since 2019/7/19.
 */
@Getter
@Setter
public class HttpSendResult extends SendResult {
    private int statusCode;
    private long elapsedMs;
    private int receivedBytes;
    private boolean truncated, cancelled;
    private String headers;

    private String body;

    private String cookies;
}
