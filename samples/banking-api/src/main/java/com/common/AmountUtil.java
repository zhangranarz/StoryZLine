package com.common;

import java.math.BigDecimal;

/** Plain static helper, no component. */
public final class AmountUtil {

    private AmountUtil() {
    }

    public static boolean isPositive(BigDecimal amount) {
        return amount != null && amount.signum() > 0;
    }
}
