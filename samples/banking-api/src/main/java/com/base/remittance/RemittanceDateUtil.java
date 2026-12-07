package com.base.remittance;

import java.time.LocalDate;

import org.springframework.stereotype.Component;

/** A helper of the remittance routes: not a Camel Processor, called by method name. */
@Component("remittanceDateUtil")
public class RemittanceDateUtil {

    public LocalDate valueDate(LocalDate submitted) {
        return submitted.plusDays(2);
    }
}
