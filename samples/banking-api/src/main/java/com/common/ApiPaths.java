package com.common;

/** Paths shared by the endpoints (demo file for StoryZLine; not real code). */
public final class ApiPaths {

    public static final String CARDS = "/cards";
    public static final String CARD_ID = "/{cardId}";

    /** Paths of the card limits, built from the ones above. */
    public static final class Limits {
        public static final String DAILY = CARD_ID + "/limits" + "/daily";
    }

    private ApiPaths() {
    }
}
