package com.endpoint;

import javax.ws.rs.*;
import javax.ws.rs.core.Response;

/** Transfers between own accounts, JAX-RS style (demo file for StoryZLine; not real code). */
@Path("/transfers")
public class TransferEndpoint {

    @POST
    public Response createTransfer(TransferRequest request) {
        return Response.ok(transfers.create(request)).build();
    }

    @GET
    @Path("/{transferRef}")
    public Response getTransfer(@PathParam("transferRef") String transferRef) {
        return Response.ok(transfers.find(transferRef)).build();
    }

    @DELETE
    @Path("/{transferRef}")
    public Response cancelTransfer(@PathParam("transferRef") String transferRef) {
        transfers.cancel(transferRef);
        return Response.noContent().build();
    }
}
