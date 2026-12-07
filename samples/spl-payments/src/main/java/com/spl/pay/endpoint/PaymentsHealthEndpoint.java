package com.spl.pay.endpoint;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Replaces /spl/health of spl-core (demo file for StoryZLine; not real code). */
@RestController
public class PaymentsHealthEndpoint {

    @GetMapping("/spl/health")
    public String paymentsHealth() {
        return "UP";
    }
}
