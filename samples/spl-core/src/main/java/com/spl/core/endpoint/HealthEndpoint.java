package com.spl.core.endpoint;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** In every SPL application, unless it has its own (demo file for StoryZLine; not real code). */
@RestController
public class HealthEndpoint {

    @GetMapping("/spl/health")
    public String health() {
        return "UP";
    }

    @GetMapping("/spl/version")
    public String version() {
        return "core";
    }
}
