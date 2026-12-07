package com.base.util;

/** Helpers for amounts and accounts (demo file for StoryZLine; not real code). Not a component or a Processor. */
public final class MoneyUtils {

    private MoneyUtils() {
    }

    public static String mask(String account) {
        return account == null ? null : account.replaceAll(".(?=.{4})", "*");
    }
}
