// Forwards every request to the `eligo` Worker through a service binding.
export default {
  fetch(request, env) {
    return env.ELIGO.fetch(request);
  },
};
